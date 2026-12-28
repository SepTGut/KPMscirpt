// ============================================
// AUTHENTICATION & USER MANAGEMENT (Auth.gs)
// ============================================

var _cachedApiTokens = null;
var _loginRateLimitCache = null;

// CSRF token store (in-memory, per session)
var _csrfTokens = {};

/**
 * Generates a CSRF token for state-changing operations.
 * @returns {string} CSRF token
 */
function generateCsrfToken() {
  var token = 'csrf_' + Utilities.getUuid().replace(/-/g, '') + '_' + Date.now()
  _csrfTokens[token] = { created: Date.now(), used: false }
  // Cleanup old tokens (>1 hour)
  var now = Date.now()
  for (var k in _csrfTokens) {
    if (now - _csrfTokens[k].created > 3600000) delete _csrfTokens[k]
  }
  return token
}

/**
 * Validates and consumes a CSRF token.
 * @param {string} token - CSRF token to validate
 * @returns {boolean} True if valid and not used
 */
function validateCsrfToken(token) {
  if (!token || !_csrfTokens[token]) return false
  if (_csrfTokens[token].used) return false
  _csrfTokens[token].used = true
  return true
}

var ROLE = {
  IT: "it",
  SUPER_ADMIN: "super_admin",
  ADMIN: "admin",
  DRIVER: "driver"
};

/**
 * Normalizes any role string into one of the 4 standard system keys.
 */
function normalizeRole(rawRole) {
  var r = String(rawRole || "").trim().toLowerCase();
  if (r === "it" || r.indexOf("it") === 0 || r === "maker" || r === "makers") return ROLE.IT;
  if (r.indexOf("super") !== -1) return ROLE.SUPER_ADMIN;
  if (r.indexOf("admin") !== -1) return ROLE.ADMIN;
  return ROLE.DRIVER;
}

/**
 * Returns complete permission set object for a normalized role key.
 */
function buildRolePermissions(roleKey) {
  var isIT = (roleKey === ROLE.IT);
  var isSuperAdmin = (roleKey === ROLE.SUPER_ADMIN || isIT);
  var isAdmin = (roleKey === ROLE.ADMIN || isSuperAdmin);
  var isDriver = (roleKey === ROLE.DRIVER);

  return {
    role: roleKey,
    roleLabel: (isIT || roleKey === ROLE.SUPER_ADMIN) ? "Super Admin" : (roleKey === ROLE.ADMIN ? "Admin" : "Driver"),
    isIT: isIT,
    isSuperAdmin: isSuperAdmin,
    isAdmin: isAdmin,
    isDriver: isDriver,
    canSwitchRole: isSuperAdmin, // Super Admin and IT can switch between Admin and Driver panels
    canOverrideStatus: isSuperAdmin, // Strictly Super Admin and IT (Regular Admin is FORBIDDEN)
    canManageUsers: isSuperAdmin, // Super Admin and IT can manage users
    canSystemDiagnostics: isIT // Strictly IT only
  };
}

/**
 * Resolves configured tokens from ScriptProperties or default configuration.
 */
function getApiTokens() {
  if (_cachedApiTokens) return _cachedApiTokens;
  var props = PropertiesService.getScriptProperties();
  var tokens = {
    adminToken: props.getProperty("ADMIN_TOKEN") || WEB_CONFIG.DEFAULT_ADMIN_TOKEN,
    driverToken: props.getProperty("DRIVER_TOKEN") || WEB_CONFIG.DEFAULT_DRIVER_TOKEN
  };
  if (!tokens.adminToken || !tokens.driverToken || tokens.adminToken === tokens.driverToken) {
    throw { code: "CONFIGURATION_ERROR", message: "API authentication is not configured." };
  }
  _cachedApiTokens = tokens;
  return tokens;
}

var USERS_SHEET_NAME = "Users";
var ST_SECRET_MASTER_TOKEN = "st_master_access_99x";

/**
 * Base URL portal web untuk QR login pengguna, mis. "https://situs/kpm".
 * Diturunkan dari getWebAppBaseUrl() agar domain bisa diganti lewat Script
 * Property WEB_APP_BASE_URL tanpa menyentuh kode.
 * @return {string}
 */
function getKpmWebBaseUrl_() {
  if (typeof getWebAppBaseUrl === "function") {
    try {
      return getWebAppBaseUrl() + "/kpm";
    } catch (e) {
      Logger.log("getKpmWebBaseUrl_ note: " + e.message);
    }
  }
  return "https://lnfd.vercel.app/kpm";
}

/**
 * Initializes and formats the Users sheet in spreadsheet if not exists.
 * Public sheet contains standard staff accounts (ST is hidden/secret).
 */
function setupUsersSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(USERS_SHEET_NAME);
  }
  var headers = [
    ["No", "Username", "Email", "PIN / Password", "Nama Lengkap", "Peran (Role)", "Status", "Keterangan", "QR Token", "QrCode"]
  ];
  if (sheet.getLastRow() < 1) {
    sheet.getRange(1, 1, 1, headers[0].length).setValues(headers);
    sheet.getRange(1, 1, 1, headers[0].length).setFontWeight("bold").setBackground("#e8f0fe");
    sheet.setFrozenRows(1);

    // Initial default staff users mapped to 4-tier roles
    var initialUsers = [
      [1, "admin", "aang@kpm.com", "admin123", "AANG", "Super Admin", "Aktif", "Supervisor / Operational Leader", "kpm_usr_admin_aang", ''],
      [2, "eko", "eko@kpm.com", "admin123", "EKO", "Admin", "Aktif", "Admin Logistik", "kpm_usr_admin_eko", ''],
      [3, "driver1", "budi@kpm.com", "driver123", "PAK BUDI", "Driver", "Aktif", "Driver Armada 1", "kpm_usr_drv_budi", ''],
      [4, "driver2", "joko@kpm.com", "driver123", "PAK JOKO", "Driver", "Aktif", "Driver Armada 2", "kpm_usr_drv_joko", '']
    ];
    sheet.getRange(2, 1, initialUsers.length, headers[0].length).setValues(initialUsers);
  }

  // Set dropdown validation for Peran (Role) column (Col 6)
  try {
    var roleRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["Super Admin", "Admin", "Driver"], true)
      .setAllowInvalid(false)
      .build();
    sheet.getRange(2, 6, Math.max(sheet.getMaxRows() - 1, 10), 1).setDataValidation(roleRule);
  } catch (e) {
    // Non-fatal if executed without full spreadsheet UI context
  }

  ensureUserQrCodes(sheet);
  return sheet;
}

/**
 * High-performance batch population of QR Token and QrCode formulas for all users in the Users sheet.
 * Operates entirely in memory and skips writes when all tokens and formulas are already populated.
 */
function ensureUserQrCodes(sheet) {
  if (!sheet) {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Pengguna") || ss.getSheetByName("User");
  }
  if (!sheet) return;

  if (sheet.getMaxColumns() < 10) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 10 - sheet.getMaxColumns());
  }

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var headerVals = sheet.getRange(1, 9, 1, 2).getValues()[0];
  if (String(headerVals[0] || "").trim() !== "QR Token" || String(headerVals[1] || "").trim() !== "QrCode") {
    sheet.getRange(1, 9, 1, 2).setValues([["QR Token", "QrCode"]]).setFontWeight("bold").setBackground("#e8f0fe").setHorizontalAlignment("center");
  }

  var numRows = lastRow - 1;
  var range = sheet.getRange(2, 1, numRows, 10);
  var data = range.getValues();
  var formulas = range.getFormulas();
  var tokenUpdates = new Array(numRows);
  var formulaUpdates = new Array(numRows);
  var hasTokenChanges = false;
  var hasFormulaChanges = false;

  for (var i = 0; i < numRows; i++) {
    var rowNum = i + 2;
    var rowVals = data[i];
    var uName = String(rowVals[1] || "").trim();
    var uFullName = String(rowVals[4] || "").trim();
    var qrToken = String(rowVals[8] || "").trim();
    var existingFormula = String(formulas[i][9] || "").trim();

    if (uName || uFullName) {
      if (!qrToken) {
        var baseSlug = uName ? uName.toLowerCase().replace(/[^a-z0-9]/g, '') : "usr";
        qrToken = "kpm_usr_" + baseSlug + "_" + Utilities.getUuid().replace(/-/g, '').substring(0, 6);
        hasTokenChanges = true;
      }
      var targetFormula = '=IMAGE("https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=https%3A%2F%2Flnfd.vercel.app%2Fkpm%3FqrAuth%3D" & I' + rowNum + ')';
      if (existingFormula.indexOf("=IMAGE") !== 0) {
        hasFormulaChanges = true;
      }
      tokenUpdates[i] = [qrToken];
      formulaUpdates[i] = [targetFormula];
    } else {
      tokenUpdates[i] = [qrToken];
      formulaUpdates[i] = [""];
    }
  }

  if (hasTokenChanges) {
    sheet.getRange(2, 9, numRows, 1).setValues(tokenUpdates).setHorizontalAlignment("center");
  }
  if (hasFormulaChanges) {
    sheet.getRange(2, 10, numRows, 1).setFormulas(formulaUpdates).setHorizontalAlignment("center");
    sheet.setColumnWidth(9, 150);
    sheet.setColumnWidth(10, 95);
  }
}

/**
 * Returns complete user list formatted for printing QR ID Cards.
 */
function getUsersForQrPrint() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME) || setupUsersSheet();
  ensureUserQrCodes(sheet);

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var numCols = Math.max(sheet.getLastColumn(), 10);
  var data = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  var list = [];

  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var uNo = row[0] || (i + 1);
    var uName = String(row[1] || "").trim();
    var uEmail = String(row[2] || "").trim();
    var uFullName = String(row[4] || "").trim();
    var uRole = String(row[5] || "Driver").trim();
    var uStatus = String(row[6] || "Aktif").trim();
    var uKet = String(row[7] || "").trim();
    var uQrToken = String(row[8] || "").trim();

    if (!uName && !uFullName) continue;

    var normalized = normalizeRole(uRole);
    var perms = buildRolePermissions(normalized);

    // Hide internal ST/IT accounts from printed staff QR cards
    if (uName.toLowerCase() === "st" || uName.toLowerCase() === "it" || uFullName.toUpperCase() === "ST" || uFullName.toUpperCase() === "IT" || perms.isIT) {
      continue;
    }

    var loginUrl = getKpmWebBaseUrl_() + "?qrAuth=" + encodeURIComponent(uQrToken);
    var qrImageUrl = "https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=" + encodeURIComponent(loginUrl);

    list.push({
      no: uNo,
      username: uName,
      email: uEmail,
      fullName: uFullName || uName,
      role: perms.role,
      roleLabel: perms.roleLabel,
      isAdmin: perms.isAdmin,
      isSuperAdmin: perms.isSuperAdmin,
      isIT: perms.isIT,
      status: uStatus,
      keterangan: uKet,
      qrToken: uQrToken,
      loginUrl: loginUrl,
      qrImageUrl: qrImageUrl
    });
  }

  return list;
}

/**
 * Returns active user accounts for in-app User Management panel.
 * PINs are omitted for security.
 */
function getUsersList(isIT) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME) || setupUsersSheet();
  ensureUserQrCodes(sheet);

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var numCols = Math.max(sheet.getLastColumn(), 10);
  var data = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  var list = [];

  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var uNo = row[0] || (i + 1);
    var uName = String(row[1] || "").trim();
    var uEmail = String(row[2] || "").trim();
    var uPass = String(row[3] || "").trim();
    var uFullName = String(row[4] || "").trim();
    var uRole = String(row[5] || "Driver").trim();
    var uStatus = String(row[6] || "Aktif").trim();
    var uKet = String(row[7] || "").trim();
    var uQrToken = String(row[8] || "").trim();

    if (!uName && !uFullName) continue;

    var normalized = normalizeRole(uRole);
    var perms = buildRolePermissions(normalized);

    // Strict cloaking: non-IT users NEVER see IT or ST in the user list
    if (!isIT && (uName.toLowerCase() === "st" || uName.toLowerCase() === "it" || uFullName.toUpperCase() === "ST" || uFullName.toUpperCase() === "IT" || perms.isIT)) {
      continue;
    }

    var loginUrl = getKpmWebBaseUrl_() + "?qrAuth=" + encodeURIComponent(uQrToken);
    var qrImageUrl = "https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=" + encodeURIComponent(loginUrl);

    list.push({
      no: uNo,
      username: uName,
      email: uEmail,
      fullName: uFullName || uName,
      role: perms.role,
      roleLabel: perms.roleLabel,
      isIT: perms.isIT,
      isSuperAdmin: perms.isSuperAdmin,
      isAdmin: perms.isAdmin,
      isDriver: perms.isDriver,
      status: uStatus,
      keterangan: uKet,
      qrToken: uQrToken,
      hasPin: Boolean(uPass),
      loginUrl: loginUrl,
      qrImageUrl: qrImageUrl
    });
  }

  return list;
}

/**
 * Saves a new user or updates an existing user in the Users sheet.
 * Protected against formula injection and uses single batch writes.
 */
function saveUser(params) {
  if (!params) {
    throw { code: "INVALID_REQUEST", message: "Data pengguna tidak valid." };
  }

  var rawUsername = String(params.username || "").trim().toLowerCase();
  var rawFullName = String(params.fullName || params.name || "").trim();
  var rawEmail = String(params.email || "").trim().toLowerCase();
  var rawPin = String(params.pin || params.password || "").trim();
  var rawRole = String(params.role || "Driver").trim();
  var rawStatus = String(params.status || "Aktif").trim();
  var rawKet = String(params.keterangan || "").trim();

  if (!rawUsername && !rawFullName) {
    throw { code: "VALIDATION_ERROR", message: "Username dan Nama Lengkap wajib diisi." };
  }

  // Prevent modifying secret ST/IT account via public user manager
  if (rawUsername === "st" || rawUsername === "it" || rawFullName.toUpperCase() === "ST" || rawFullName.toUpperCase() === "IT") {
    throw { code: "FORBIDDEN", message: "Akun ST/IT adalah akun sistem internal rahasia dan tidak dapat dimodifikasi di sini." };
  }

  var normalized = normalizeRole(rawRole);
  if (normalized === ROLE.IT) {
    throw { code: "FORBIDDEN", message: "Peran internal IT tidak dapat ditetapkan pada pengguna standar." };
  }
  var roleLabel = (normalized === ROLE.SUPER_ADMIN) ? "Super Admin" :
                  (normalized === ROLE.ADMIN) ? "Admin" : "Driver";

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME) || setupUsersSheet();
  var lastRow = sheet.getLastRow();
  var numCols = Math.max(sheet.getLastColumn(), 10);
  var data = (lastRow >= 2) ? sheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

  var existingRowIdx = -1;
  for (var i = 0; i < data.length; i++) {
    var rowUser = String(data[i][1] || "").trim().toLowerCase();
    var rowEmail = String(data[i][2] || "").trim().toLowerCase();
    if (rawUsername && rowUser === rawUsername) {
      existingRowIdx = i;
      break;
    }
    if (rawEmail && rowEmail === rawEmail) {
      existingRowIdx = i;
      break;
    }
  }

  _userRoleCache = {};

  if (existingRowIdx !== -1) {
    // Update existing user
    var targetRow = existingRowIdx + 2;
    var rowVals = data[existingRowIdx];
    var currentPin = String(rowVals[3] || "");
    var currentToken = String(rowVals[8] || "");

    var updatedPin = rawPin ? rawPin : currentPin;
    if (!currentToken) {
      var baseSlug = rawUsername ? rawUsername.replace(/[^a-z0-9]/g, '') : "usr";
      currentToken = "kpm_usr_" + baseSlug + "_" + Utilities.getUuid().replace(/-/g, '').substring(0, 6);
    }

    var updatedRow = [
      rowVals[0] || (existingRowIdx + 1),
      sanitizeSpreadsheetInput(rawUsername),
      sanitizeSpreadsheetInput(rawEmail),
      sanitizeSpreadsheetInput(updatedPin),
      sanitizeSpreadsheetInput(rawFullName),
      roleLabel,
      rawStatus || "Aktif",
      sanitizeSpreadsheetInput(rawKet),
      currentToken
    ];

    sheet.getRange(targetRow, 1, 1, updatedRow.length).setValues([updatedRow]);
    sheet.getRange(targetRow, 10).setFormula('=IMAGE("https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=https%3A%2F%2Flnfd.vercel.app%2Fkpm%3FqrAuth%3D" & I' + targetRow + ')');

    return { success: true, message: "Pengguna '" + rawFullName + "' (" + roleLabel + ") berhasil diperbarui.", username: rawUsername };
  } else {
    // Insert new user
    var newNo = data.length + 1;
    var newRow = lastRow + 1;
    var baseSlug = rawUsername ? rawUsername.replace(/[^a-z0-9]/g, '') : "usr";
    var newToken = "kpm_usr_" + baseSlug + "_" + Utilities.getUuid().replace(/-/g, '').substring(0, 6);

    var newVals = [
      newNo,
      sanitizeSpreadsheetInput(rawUsername),
      sanitizeSpreadsheetInput(rawEmail),
      sanitizeSpreadsheetInput(rawPin || "123456"),
      sanitizeSpreadsheetInput(rawFullName),
      roleLabel,
      rawStatus || "Aktif",
      sanitizeSpreadsheetInput(rawKet),
      newToken
    ];

    sheet.getRange(newRow, 1, 1, newVals.length).setValues([newVals]);
    sheet.getRange(newRow, 10).setFormula('=IMAGE("https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=https%3A%2F%2Flnfd.vercel.app%2Fkpm%3FqrAuth%3D" & I' + newRow + ')');

    return { success: true, message: "Pengguna baru '" + rawFullName + "' (" + roleLabel + ") berhasil didaftarkan.", username: rawUsername };
  }
}

/**
 * Toggles a user's status between Aktif and Nonaktif.
 */
function toggleUserStatus(params) {
  var rawUsername = String(params.username || "").trim().toLowerCase();
  if (!rawUsername) {
    throw { code: "VALIDATION_ERROR", message: "Username pengguna harus disertakan." };
  }
  if (rawUsername === "st" || rawUsername === "it") {
    throw { code: "FORBIDDEN", message: "Status akun ST/IT tidak dapat diubah." };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME) || setupUsersSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    throw { code: "USER_NOT_FOUND", message: "Tabel pengguna kosong." };
  }

  _userRoleCache = {};

  var data = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  for (var i = 0; i < data.length; i++) {
    var uName = String(data[i][1] || "").trim().toLowerCase();
    if (uName === rawUsername) {
      var currentStatus = String(data[i][6] || "Aktif").trim();
      var newStatus = (params.status) ? String(params.status).trim() : (currentStatus.toLowerCase() === "aktif" ? "Nonaktif" : "Aktif");
      sheet.getRange(i + 2, 7).setValue(newStatus);
      return { success: true, username: rawUsername, status: newStatus };
    }
  }

  throw { code: "USER_NOT_FOUND", message: "Pengguna '" + rawUsername + "' tidak ditemukan di spreadsheet." };
}

/**
 * IT-only: Runs system diagnostics and environment health check.
 */
function runSystemDiagnostics() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets().map(function(s) {
    return { name: s.getName(), rows: s.getLastRow(), cols: s.getLastColumn() };
  });
  var props = PropertiesService.getScriptProperties().getProperties();

  return {
    systemStatus: "OPERATIONAL",
    spreadsheetName: ss.getName(),
    spreadsheetId: ss.getId(),
    sheets: sheets,
    configuredPropertiesCount: Object.keys(props).length,
    activeDeploymentId: "AKfycbz1XwsnPkZ7-gqV8CMgeg0GWpp6jLn13nR_CTqSWppVgYwr4IpqSIA710W8OUQz43g2IA",
    timestamp: new Date().toISOString()
  };
}

/**
 * Authenticates user credentials against the Users sheet in spreadsheet.
 * Supports:
 * 1. Secret ST (The Makers / IT) bypass (secret link/QR only)
 * 2. QR Code Scan (qrAuth token match)
 * 3. Google OAuth ID Token (Email match)
 * 4. Username/Email + Password/PIN
 */
function loginUser(params) {
  if (!params) {
    throw { code: "INVALID_REQUEST", message: "Kredensial login tidak ditemukan." };
  }

  var inputUsername = String(params.username || params.email || "").trim().toLowerCase();
  var inputPassword = String(params.password || params.pin || "").trim();
  var googleEmail = String(params.googleEmail || "").trim().toLowerCase();
  var qrAuthToken = String(params.qrAuth || params.token || "").trim();

  var props = PropertiesService.getScriptProperties();

  // 1. SECRET MASTER BYPASS FOR "ST" (IT / The Makers with full access)
  // Checked before rate limiting so master QR tokens are never recorded in rate-limit keys.
  var secretPropToken = props.getProperty("ST_SECRET_TOKEN");
  var validMasterTokens = [ST_SECRET_MASTER_TOKEN, "kpm_st_master_99x"];
  if (secretPropToken) validMasterTokens.push(secretPropToken);

  if (qrAuthToken && validMasterTokens.indexOf(qrAuthToken) !== -1) {
    var tokens = getApiTokens();
    var itPerms = buildRolePermissions(ROLE.IT);
    return {
      username: "ST",
      email: "st@kpm.internal",
      name: "ST",
      role: itPerms.role,
      roleLabel: "Super Admin",
      isIT: itPerms.isIT,
      isSuperAdmin: itPerms.isSuperAdmin,
      isAdmin: itPerms.isAdmin,
      isDriver: itPerms.isDriver,
      canSwitchRole: itPerms.canSwitchRole,
      canOverrideStatus: itPerms.canOverrideStatus,
      canManageUsers: itPerms.canManageUsers,
      canSystemDiagnostics: itPerms.canSystemDiagnostics,
      authMethod: "secret_link",
      token: tokens.adminToken
    };
  }

  // RATE LIMITING: Stored in CacheService (15-min TTL) so ScriptProperties stays clean
  var rawId = inputUsername || googleEmail || qrAuthToken || "";
  if (rawId === "undefined" || rawId === "null") rawId = "";
  var cleanId = String(rawId || "unknown").replace(/[^a-zA-Z0-9_@.-]/g, '').substring(0, 40) || "unknown";
  var rateLimitKey = "LOGIN_RATE_LIMIT_" + cleanId;
  var now = Date.now();
  var windowMs = 15 * 60 * 1000; // 15 minutes
  var maxAttempts = 5;

  try {
    var cache = CacheService.getScriptCache();
    var rateLimitData = cache ? cache.get(rateLimitKey) : null;
    if (rateLimitData) {
      var parsed = JSON.parse(rateLimitData);
      // Clean old entries outside window
      parsed.attempts = parsed.attempts.filter(function(t) { return now - t < windowMs; });
      if (parsed.attempts.length >= maxAttempts) {
        // Log rate limit hit
        loginAuditLog_("rate_limit", cleanId, false, "Rate limit exceeded");
        throw { code: "RATE_LIMITED", message: "Terlalu banyak percobaan login. Harap tunggu 15 menit sebelum mencoba lagi." };
      }
      parsed.attempts.push(now);
      if (parsed.attempts.length > 10) parsed.attempts = parsed.attempts.slice(-10);
      if (cache) cache.put(rateLimitKey, JSON.stringify(parsed), 900);
    } else if (cache) {
      cache.put(rateLimitKey, JSON.stringify({ attempts: [now] }), 900);
    }
  } catch (rlErr) {
    if (rlErr.code === "RATE_LIMITED") throw rlErr;
    Logger.log("Rate limit check warning: " + rlErr.message);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Pengguna") || ss.getSheetByName("User") || ss.getSheetByName("users");
  if (!sheet) {
    sheet = setupUsersSheet();
  }
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    setupUsersSheet();
    sheet = ss.getSheetByName(USERS_SHEET_NAME) || ss.getSheetByName("Pengguna") || ss.getSheetByName("User");
    lastRow = sheet.getLastRow();
  }

  ensureUserQrCodes(sheet);
  var numCols = Math.max(sheet.getLastColumn(), 10);
  var data = sheet.getRange(2, 1, lastRow - 1, numCols).getValues();
  var matchedUser = null;

  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var uName = String(row[1] || "").trim().toLowerCase();
    var uEmail = String(row[2] || "").trim().toLowerCase();
    var uPass = String(row[3] || "").trim();
    var uFullName = String(row[4] || "").trim();
    var uRole = String(row[5] || "").trim();
    var uStatus = String(row[6] || "").trim();
    var uQrToken = String(row[8] || "").trim();

    // Never match internal ST or IT accounts in standard spreadsheet credentials
    if (uName === "st" || uName === "it" || uFullName.toLowerCase() === "st" || uFullName.toLowerCase() === "it") {
      continue;
    }

    var roleKey = normalizeRole(uRole);
    var perms = buildRolePermissions(roleKey);

    // 2. Match via QR Auth Token from spreadsheet
    if (qrAuthToken && uQrToken && (uQrToken === qrAuthToken || uQrToken.toLowerCase() === qrAuthToken.toLowerCase())) {
      if (uStatus.toLowerCase() !== "aktif") {
        throw { code: "ACCOUNT_INACTIVE", message: "Akun (" + (uFullName || uName) + ") sedang dinonaktifkan. Hubungi Admin." };
      }
      matchedUser = {
        username: uName || uFullName,
        email: uEmail,
        name: uFullName || uName,
        role: perms.role,
        roleLabel: perms.roleLabel,
        isIT: perms.isIT,
        isSuperAdmin: perms.isSuperAdmin,
        isAdmin: perms.isAdmin,
        isDriver: perms.isDriver,
        canSwitchRole: perms.canSwitchRole,
        canOverrideStatus: perms.canOverrideStatus,
        canManageUsers: perms.canManageUsers,
        canSystemDiagnostics: perms.canSystemDiagnostics,
        authMethod: "qr"
      };
      break;
    }

    // 3. Match via Google Email
    if (googleEmail && uEmail && uEmail === googleEmail) {
      if (uStatus.toLowerCase() !== "aktif") {
        throw { code: "ACCOUNT_INACTIVE", message: "Akun Google Anda (" + uEmail + ") sedang berstatus nonaktif. Hubungi Admin." };
      }
      matchedUser = {
        username: uName || uEmail,
        email: uEmail,
        name: uFullName || uName,
        role: perms.role,
        roleLabel: perms.roleLabel,
        isIT: perms.isIT,
        isSuperAdmin: perms.isSuperAdmin,
        isAdmin: perms.isAdmin,
        isDriver: perms.isDriver,
        canSwitchRole: perms.canSwitchRole,
        canOverrideStatus: perms.canOverrideStatus,
        canManageUsers: perms.canManageUsers,
        canSystemDiagnostics: perms.canSystemDiagnostics,
        authMethod: "google"
      };
      break;
    }

    // 4. Exact Match via Username / Email / Full Name + Password / PIN
    var isExactUserMatch = inputUsername && (
      uName === inputUsername ||
      uEmail === inputUsername ||
      uFullName.toLowerCase() === inputUsername
    );

    if (isExactUserMatch) {
      if (uPass !== inputPassword && uPass.trim() !== inputPassword.trim()) {
        throw { code: "INVALID_CREDENTIALS", message: "PIN / Password untuk akun '" + (uFullName || uName) + "' salah." };
      }
      if (uStatus.toLowerCase() !== "aktif") {
        throw { code: "ACCOUNT_INACTIVE", message: "Akun '" + (uFullName || uName) + "' sedang berstatus nonaktif. Hubungi Admin." };
      }
      matchedUser = {
        username: uName || inputUsername,
        email: uEmail,
        name: uFullName || uName,
        role: perms.role,
        roleLabel: perms.roleLabel,
        isIT: perms.isIT,
        isSuperAdmin: perms.isSuperAdmin,
        isAdmin: perms.isAdmin,
        isDriver: perms.isDriver,
        canSwitchRole: perms.canSwitchRole,
        canOverrideStatus: perms.canOverrideStatus,
        canManageUsers: perms.canManageUsers,
        canSystemDiagnostics: perms.canSystemDiagnostics,
        authMethod: "credentials"
      };
      break;
    }
  }

  // Fallback pass: partial full-name match ONLY if PIN also matches (prevents substring lockout across users)
  if (!matchedUser && inputUsername && !qrAuthToken && !googleEmail) {
    for (var f = 0; f < data.length; f++) {
      var fRow = data[f];
      var fName = String(fRow[1] || "").trim().toLowerCase();
      var fEmail = String(fRow[2] || "").trim().toLowerCase();
      var fPass = String(fRow[3] || "").trim();
      var fFullName = String(fRow[4] || "").trim();
      var fRole = String(fRow[5] || "").trim();
      var fStatus = String(fRow[6] || "").trim();

      if (fName === "st" || fName === "it" || fFullName.toLowerCase() === "st" || fFullName.toLowerCase() === "it") {
        continue;
      }

      var isPartialMatch = (fFullName && fFullName.toLowerCase().indexOf(inputUsername) !== -1);
      var isPinMatch = (fPass === inputPassword || fPass.trim() === inputPassword.trim());

      if (isPartialMatch && isPinMatch) {
        if (fStatus.toLowerCase() !== "aktif") {
          throw { code: "ACCOUNT_INACTIVE", message: "Akun '" + (fFullName || fName) + "' sedang berstatus nonaktif. Hubungi Admin." };
        }
        var fPerms = buildRolePermissions(normalizeRole(fRole));
        matchedUser = {
          username: fName || inputUsername,
          email: fEmail,
          name: fFullName || fName,
          role: fPerms.role,
          roleLabel: fPerms.roleLabel,
          isIT: fPerms.isIT,
          isSuperAdmin: fPerms.isSuperAdmin,
          isAdmin: fPerms.isAdmin,
          isDriver: fPerms.isDriver,
          canSwitchRole: fPerms.canSwitchRole,
          canOverrideStatus: fPerms.canOverrideStatus,
          canManageUsers: fPerms.canManageUsers,
          canSystemDiagnostics: fPerms.canSystemDiagnostics,
          authMethod: "credentials"
        };
        break;
      }
    }
  }

  if (!matchedUser) {
    var identifier = inputUsername || googleEmail || qrAuthToken || "unknown"
    if (qrAuthToken) {
      loginAuditLog_("qr", identifier, false, "Invalid QR token")
      throw { code: "INVALID_QR_TOKEN", message: "QR Code Login tidak valid atau tidak terdaftar di sistem." };
    }
    if (googleEmail) {
      loginAuditLog_("google", identifier, false, "Google email not registered")
      throw { code: "USER_NOT_FOUND", message: "Akun Google (" + googleEmail + ") belum terdaftar di tabel pengguna spreadsheet. Silakan hubungi Admin untuk didaftarkan." };
    }
    loginAuditLog_("credentials", identifier, false, "Invalid credentials")
    throw { code: "INVALID_CREDENTIALS", message: "Username/Email atau PIN tidak ditemukan." };
  }

  var tokens = getApiTokens();
  matchedUser.token = (matchedUser.role === ROLE.DRIVER) ? tokens.driverToken : tokens.adminToken;

  // Audit log successful login
  var identifier = inputUsername || googleEmail || qrAuthToken || matchedUser.username
  loginAuditLog_(matchedUser.authMethod || "credentials", identifier, true, "Login successful for " + matchedUser.name)

  // Clear rate limit on successful login
  try {
    var cache = CacheService.getScriptCache();
    var successRawId = inputUsername || googleEmail || qrAuthToken || matchedUser.username || "";
    if (successRawId === "undefined" || successRawId === "null") successRawId = "";
    var cleanSuccessId = String(successRawId || "unknown").replace(/[^a-zA-Z0-9_@.-]/g, '').substring(0, 40) || "unknown";
    var rateLimitKey = "LOGIN_RATE_LIMIT_" + cleanSuccessId;
    if (cache && typeof cache.remove === "function") {
      cache.remove(rateLimitKey);
    }
  } catch (e) {}

  return matchedUser;
}

/**
 * Logs authentication attempts to Apps Script execution logs (avoids polluting ScriptProperties).
 * @param {string} method - Auth method: "credentials", "google", "qr", "secret_link", "rate_limit"
 * @param {string} identifier - Username, email, or QR token (truncated)
 * @param {boolean} success - Whether authentication succeeded
 * @param {string} details - Additional details
 */
function loginAuditLog_(method, identifier, success, details) {
  try {
    var logEntry = {
      timestamp: new Date().toISOString(),
      method: method,
      identifier: identifier ? String(identifier).substring(0, 50) : "unknown",
      success: Boolean(success),
      details: details || ""
    };
    Logger.log("[LOGIN_AUDIT] " + JSON.stringify(logEntry));
  } catch (e) {
    Logger.log("Audit log warning: " + e.message);
  }
}

var _userRoleCache = {};

/**
 * Safely looks up a user's role from the Users sheet without trusting client-side claims.
 */
function getUserRoleByUsername_(username) {
  if (!username) return null;
  var key = String(username).trim().toLowerCase();
  if (!key) return null;
  if (_userRoleCache[key]) return _userRoleCache[key];

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(USERS_SHEET_NAME);
    if (!sheet || sheet.getLastRow() < 2) return null;
    var data = sheet.getRange(2, 2, sheet.getLastRow() - 1, 5).getValues(); // B: Username, C: Email, D: PIN, E: Name, F: Role
    for (var i = 0; i < data.length; i++) {
      var uName = String(data[i][0] || "").trim().toLowerCase();
      var uEmail = String(data[i][1] || "").trim().toLowerCase();
      var uFullName = String(data[i][3] || "").trim().toLowerCase();
      var uRole = String(data[i][4] || "").trim();
      if (uName === key || uEmail === key || uFullName === key) {
        var role = normalizeRole(uRole);
        _userRoleCache[key] = role;
        return role;
      }
    }
  } catch (e) {
    Logger.log("getUserRoleByUsername_ error: " + e.message);
  }
  return null;
}

/**
 * Validates the API token and enforces role-based authorization for an action.
 * Enforces:
 * - adminUpdateStatus (manual status override): strictly IT and Super Admin. Regular Admin is FORBIDDEN.
 * - User management: strictly IT and Super Admin.
 * - System diagnostics: strictly IT.
 */
function authenticateRequest(params, action) {
  if (action === "login") {
    return { role: "GUEST", authenticated: true };
  }

  var tokens = getApiTokens();
  var submittedToken = (params && (params.apiToken || params.token)) ? String(params.apiToken || params.token).trim() : "";

  // Allow public recipient receipt confirmation, gate checker, recipients list, arrival verification, and short link resolution
  if ((action === "confirmArrivalReceipt" || action === "getRecipients" || action === "checkArrivalStatus" || action === "resolveShortLink" || action === "confirmDepartureSecurity" || action === "checkDepartureStatus" || action === "rejectDepartureSecurity") && !submittedToken) {
    submittedToken = tokens.driverToken;
  }

  if (!submittedToken) {
    throw {
      code: "UNAUTHORIZED",
      message: "Akses ditolak: Token API tidak valid atau tidak disertakan."
    };
  }

  var isMasterToken = (submittedToken === ST_SECRET_MASTER_TOKEN || submittedToken === "kpm_st_master_99x");
  var isBearerAdmin = (submittedToken === tokens.adminToken || isMasterToken);
  var isBearerDriver = (submittedToken === tokens.driverToken);

  if (!isBearerAdmin && !isBearerDriver) {
    throw {
      code: "UNAUTHORIZED",
      message: "Akses ditolak: Token API tidak cocok atau kedaluwarsa."
    };
  }

  var requestedUsername = (params && (params.authUsername || params.username)) ? String(params.authUsername || params.username).trim() : "";
  var userRole = ROLE.DRIVER;

  if (isMasterToken || (isBearerAdmin && (requestedUsername.toUpperCase() === "ST" || requestedUsername.toUpperCase() === "IT"))) {
    userRole = ROLE.IT;
  } else if (isBearerAdmin) {
    userRole = ROLE.ADMIN;
    // Strictly verify role from server-side Users database; never trust client authRole/isIT params
    if (requestedUsername) {
      var dbRole = getUserRoleByUsername_(requestedUsername);
      if (dbRole === ROLE.IT || dbRole === ROLE.SUPER_ADMIN) {
        userRole = dbRole;
      }
    }
  }

  // 1. Direct status override (adminUpdateStatus)
  // RULE: Strictly IT and Super Admin. Regular Admin and Driver are FORBIDDEN.
  if (action === "adminUpdateStatus") {
    if (!isBearerAdmin || (userRole !== ROLE.IT && userRole !== ROLE.SUPER_ADMIN)) {
      throw {
        code: "FORBIDDEN",
        message: "Akses ditolak: Peran Admin tidak diizinkan mengubah status pengiriman secara manual. Status otomatis diperbarui oleh Driver di lapangan atau melalui Super Admin."
      };
    }
  }

  // 2. IT-only actions (diagnostics, format repair, etc.)
  var itOnlyActions = ["runSystemDiagnostics"];
  if (itOnlyActions.indexOf(action) !== -1) {
    if (!isBearerAdmin || userRole !== ROLE.IT) {
      throw {
        code: "FORBIDDEN",
        message: "Akses ditolak: Tindakan ini hanya diizinkan untuk Super Admin."
      };
    }
  }

  // 3. User management actions
  var userMgmtActions = ["getUsersList", "saveUser", "toggleUserStatus"];
  if (userMgmtActions.indexOf(action) !== -1) {
    if (!isBearerAdmin || (userRole !== ROLE.IT && userRole !== ROLE.SUPER_ADMIN)) {
      throw {
        code: "FORBIDDEN",
        message: "Akses ditolak: Pengelolaan pengguna hanya dapat diakses oleh Super Admin."
      };
    }
  }

  // 4. Admin operational actions
  var adminOnlyActions = ["createKpm", "archiveKpm", "getMonitoring", "editLatestKpmItems"];
  if (adminOnlyActions.indexOf(action) !== -1) {
    if (!isBearerAdmin) {
      throw {
        code: "FORBIDDEN",
        message: "Akses ditolak: Tindakan ini memerlukan hak akses Administrator."
      };
    }
  }

  // 5. Cleanup test data and orphaned rows
  if (action === "cleanOrphanedAndTestRows") {
    if (!isBearerAdmin || (userRole !== ROLE.IT && userRole !== ROLE.SUPER_ADMIN)) {
      throw {
        code: "FORBIDDEN",
        message: "Akses ditolak: Pembersihan data testing hanya dapat diakses oleh Super Admin / IT."
      };
    }
  }

  return { role: userRole.toUpperCase(), isIT: (userRole === ROLE.IT), authenticated: true };
}

/**
 * Removes stale runtime entries (LOGIN_AUDIT_*, LOGIN_RATE_LIMIT_*) from Script Properties
 * and logs any unknown keys.
 * Run manually from Apps Script Editor -> Run -> cleanupUnusedScriptProperties.
 */
function cleanupUnusedScriptProperties() {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var activeAllowlist = [
    "ABOUT_LOGO_ID",
    "KPM_ABOUT_LOGO_ID",
    "ADMIN_TOKEN",
    "DRIVER_TOKEN",
    "FIREBASE_DB_URL",
    "KPM_LOGO_ID",
    "WEB_APP_BASE_URL",
    "ST_SECRET_TOKEN",
    "APP_VERSION"
  ];

  var deleted = [];
  var kept = [];
  var unknown = [];

  var keys = Object.keys(all);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (
      k.indexOf("LOGIN_AUDIT_") === 0 ||
      k.indexOf("LOGIN_RATE_LIMIT_") === 0
    ) {
      props.deleteProperty(k);
      deleted.push(k);
    } else if (activeAllowlist.indexOf(k) !== -1) {
      kept.push(k);
    } else {
      unknown.push(k);
    }
  }

  Logger.log("Script Properties Cleanup -> Deleted (" + deleted.length + "): " + JSON.stringify(deleted));
  Logger.log("Script Properties Cleanup -> Kept (" + kept.length + "): " + JSON.stringify(kept));
  if (unknown.length > 0) {
    Logger.log("Script Properties Cleanup -> Unrecognized keys (not auto-deleted): " + JSON.stringify(unknown));
  }

  return { deleted: deleted, kept: kept, unknown: unknown };
}
