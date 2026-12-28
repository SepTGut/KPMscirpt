// ============================================
// ABOUT & SYSTEM SIGNATURE (About.gs)
// ============================================
// Author      : Setyo Guntur Samudro
// Institution : SMK Negeri 1 Madiun
// Faculty     : T.I.T.L (Teknik Instalasi Tenaga Listrik)
// ============================================

var ABOUT_CONFIG = {
  AUTHOR: "Setyo Guntur Samudro",
  INSTITUTION: "SMK Negeri 1 Madiun",
  FACULTY: "T.I.T.L (Teknik Instalasi Tenaga Listrik)",
  APP_NAME: "Sistem Otomasi KPM",
  VERSION: "1P",
  YEAR: "2026",
  LOGO_ID: "1UWZKajgW8l1vJX7pTL8kYuF7A6tprIjT"
};

// ============================================
// PRE-HASHED DIGITAL SIGNATURE & SYSTEM SEAL
// ============================================
var _SYSTEM_SEAL = Object.freeze({
  _M_SEED: ["53475f53","4d4b4e31","4d414449","554e5f54","49544c5f","32303236","5f415554","484f525f","494e5445","47524954","595f5341","4c545f56","38"],
  EXPECTED_META_SEAL: "5c703d9c56e1f57e1a3b6ed5903cabca75572f65b75d6818f0286287e2c0555e"
});

var _cachedIntegrityVerified = null;

function _decodeSeedChunks(chunks) {
  var hex = chunks.join('');
  var str = '';
  for (var i = 0; i < hex.length; i += 2) {
    str += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
  }
  return str;
}

function _normalizeText(str) {
  return String(str || '').trim().replace(/\s+/g, ' ');
}

function _computeSha256Hex(text) {
  var signature = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < signature.length; i++) {
    var byteVal = signature[i];
    if (byteVal < 0) byteVal += 256;
    var byteHex = byteVal.toString(16);
    if (byteHex.length === 1) byteHex = '0' + byteHex;
    hex += byteHex;
  }
  return hex;
}

/**
 * Core security integrity check.
 * Validates pre-hashed digital signatures across any account/environment.
 * If validation fails, all automation, web endpoints, and spreadsheet actions lockdown.
 */
function verifyAppSignature() {
  if (_cachedIntegrityVerified !== null) return _cachedIntegrityVerified;

  if (typeof ABOUT_CONFIG === 'undefined' || !ABOUT_CONFIG) {
    Logger.log("CRITICAL SECURITY: ABOUT_CONFIG is undefined.");
    _cachedIntegrityVerified = false;
    return false;
  }

  var metaSecret = _decodeSeedChunks(_SYSTEM_SEAL._M_SEED);

  // 1. Verify Metadata Seal with Secret Key
  var metaPayload = metaSecret + "::" +
    _normalizeText(ABOUT_CONFIG.AUTHOR) + "|" +
    _normalizeText(ABOUT_CONFIG.INSTITUTION) + "|" +
    _normalizeText(ABOUT_CONFIG.FACULTY) + "|" +
    _normalizeText(ABOUT_CONFIG.APP_NAME) + "|" +
    _normalizeText(ABOUT_CONFIG.YEAR) + "::" +
    metaSecret;

  var metaHash = _computeSha256Hex(metaPayload);
  if (metaHash !== _SYSTEM_SEAL.EXPECTED_META_SEAL) {
    Logger.log("CRITICAL SECURITY: Metadata integrity signature mismatch!");
    _cachedIntegrityVerified = false;
    return false;
  }

  // 2. Verify AboutDialog Template Existence
  try {
    var tpl = HtmlService.createTemplateFromFile('AboutDialog');
    if (!tpl) {
      Logger.log("CRITICAL SECURITY: AboutDialog template missing.");
      _cachedIntegrityVerified = false;
      return false;
    }
  } catch (err) {
    Logger.log("CRITICAL SECURITY: AboutDialog template missing or unreadable: " + err.message);
    _cachedIntegrityVerified = false;
    return false;
  }

  _cachedIntegrityVerified = true;
  return true;
}

/**
 * Reads the institution logo file ID from Script Properties (ABOUT_LOGO_ID or KPM_ABOUT_LOGO_ID) with fallback to ABOUT_CONFIG.LOGO_ID.
 */
function getEffectiveLogoId() {
  try {
    var props = PropertiesService.getScriptProperties();
    var envLogoId = props.getProperty('ABOUT_LOGO_ID') || props.getProperty('KPM_ABOUT_LOGO_ID');
    if (envLogoId && String(envLogoId).trim() && String(envLogoId).trim() !== "PASTE_YOUR_ABOUT_LOGO_FILE_ID_HERE") {
      return String(envLogoId).trim();
    }
  } catch (e) {
    Logger.log("getEffectiveLogoId warning: " + e.message);
  }
  return ABOUT_CONFIG.LOGO_ID || "";
}

/**
 * Returns author, institution, and faculty metadata.
 */
function getAppAuthorInfo() {
  var version = ABOUT_CONFIG.VERSION;
  try {
    var envVersion = PropertiesService.getScriptProperties().getProperty('APP_VERSION');
    if (envVersion && String(envVersion).trim()) {
      version = String(envVersion).trim();
    }
  } catch (e) {}

  var logoId = getEffectiveLogoId();
  var validId = (logoId && logoId !== "PASTE_YOUR_ABOUT_LOGO_FILE_ID_HERE") ? logoId : "";
  var releaseYear = parseInt(ABOUT_CONFIG.YEAR, 10) || 2026;
  var currentYear = new Date().getFullYear();
  var displayYear = currentYear > releaseYear ? (releaseYear + "–" + currentYear) : String(releaseYear);

  return {
    author: ABOUT_CONFIG.AUTHOR,
    institution: ABOUT_CONFIG.INSTITUTION,
    faculty: ABOUT_CONFIG.FACULTY,
    appName: ABOUT_CONFIG.APP_NAME,
    version: version,
    year: displayYear,
    logo: getAboutLogoSafe(),
    logoUrl: validId ? ("https://lh3.googleusercontent.com/d/" + encodeURIComponent(validId) + "=h180") : "",
    defaultLogo: _getDefaultAboutLogo_()
  };
}

/**
 * Detects an image MIME type from HTTP headers or binary magic bytes.
 * Rejects HTML pages (e.g., Google login/error pages) so they are never encoded as images.
 */
function _detectImageMime_(bytes, declaredMime) {
  if (!bytes || bytes.length < 4) return "";
  var cleanMime = String(declaredMime || "").split(";")[0].trim().toLowerCase();

  var b0 = (bytes[0] + 256) % 256;
  var b1 = (bytes[1] + 256) % 256;
  var b2 = (bytes[2] + 256) % 256;
  var b3 = (bytes[3] + 256) % 256;

  // Reject HTML error/login responses before trusting declared MIME
  if (b0 === 0x3C) {
    var head = "";
    var maxHead = Math.min(bytes.length, 32);
    for (var i = 0; i < maxHead; i++) {
      var ch = (bytes[i] + 256) % 256;
      if (ch >= 32 && ch <= 126) head += String.fromCharCode(ch);
    }
    var headLower = head.trim().toLowerCase();
    if (headLower.indexOf("<!doc") === 0 || headLower.indexOf("<html") === 0) {
      return "";
    }
  }

  if (cleanMime.indexOf("image/") === 0) return cleanMime;
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47) return "image/png";
  if (b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF) return "image/jpeg";
  if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46) return "image/gif";
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 && bytes.length >= 12) {
    var w0 = (bytes[8] + 256) % 256;
    var w1 = (bytes[9] + 256) % 256;
    var w2 = (bytes[10] + 256) % 256;
    var w3 = (bytes[11] + 256) % 256;
    if (w0 === 0x57 && w1 === 0x45 && w2 === 0x42 && w3 === 0x50) return "image/webp";
  }
  return "";
}

/**
 * Returns a visible Base64 SVG fallback badge for the About dialog.
 */
function _getDefaultAboutLogo_() {
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">' +
    '<circle cx="60" cy="60" r="54" fill="#1a73e8"/>' +
    '<text x="60" y="65" text-anchor="middle" font-family="sans-serif" font-size="22" font-weight="bold" fill="#FFFFFF">SMKN 1</text>' +
    '</svg>';
  try {
    return "data:image/svg+xml;base64," + Utilities.base64Encode(svg, Utilities.Charset.UTF_8);
  } catch (e) {
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
  }
}

/**
 * Safely fetches the author/school logo using resized Google CDN first, then DriveApp fallback.
 * Uses ABOUT_LOGO_ID (or KPM_ABOUT_LOGO_ID) Script Property if configured.
 */
var _aboutLogoMemoryCache = null;

function getAboutLogoSafe() {
  var defaultLogo = _getDefaultAboutLogo_();

  var logoId = getEffectiveLogoId();
  if (!logoId || logoId === "PASTE_YOUR_ABOUT_LOGO_FILE_ID_HERE") {
    return defaultLogo;
  }

  var cacheKey = "APP_ABOUT_LOGO_V2_" + logoId;

  // 1. RAM in-memory cache
  if (_aboutLogoMemoryCache && _aboutLogoMemoryCache.logoId === logoId) {
    return _aboutLogoMemoryCache.dataUrl;
  }

  // 2. ScriptCache
  try {
    var cache = CacheService.getScriptCache();
    var cached = cache.get(cacheKey);
    if (cached) {
      _aboutLogoMemoryCache = { logoId: logoId, dataUrl: cached };
      return cached;
    }
  } catch (e) {}

  // 3. Primary: Google CDN resized PNG (~45KB at h180 — crisp 2x retina, fits ScriptCache, works across users)
  try {
    var cdnUrl = "https://lh3.googleusercontent.com/d/" + encodeURIComponent(logoId) + "=h180";
    var resp = UrlFetchApp.fetch(cdnUrl, { muteHttpExceptions: true, followRedirects: true });
    if (resp.getResponseCode() === 200) {
      var bytes = resp.getContent();
      var headers = resp.getHeaders();
      var ct = headers["Content-Type"] || headers["content-type"] || "";
      var mime = _detectImageMime_(bytes, ct);
      if (mime) {
        var cdnDataUrl = "data:" + mime + ";base64," + Utilities.base64Encode(bytes);
        _aboutLogoMemoryCache = { logoId: logoId, dataUrl: cdnDataUrl };
        try {
          if (cdnDataUrl.length < 95000) {
            CacheService.getScriptCache().put(cacheKey, cdnDataUrl, 21600); // 6 hours
          }
        } catch (ce1) {}
        return cdnDataUrl;
      }
    }
  } catch (cdnErr) {
    Logger.log("getAboutLogoSafe CDN warning: " + cdnErr.message);
  }

  // 4. Fallback: DriveApp fetch (supports private Drive files accessible to executing user)
  try {
    var file = DriveApp.getFileById(logoId);
    var blob = file.getBlob();
    var driveBytes = blob.getBytes();
    var driveMime = _detectImageMime_(driveBytes, blob.getContentType());
    if (driveMime) {
      var dataUrl = "data:" + driveMime + ";base64," + Utilities.base64Encode(driveBytes);
      _aboutLogoMemoryCache = { logoId: logoId, dataUrl: dataUrl };
      try {
        if (dataUrl.length < 95000) {
          CacheService.getScriptCache().put(cacheKey, dataUrl, 21600); // 6 hours
        }
      } catch (ce2) {}
      return dataUrl;
    }
  } catch (err) {
    Logger.log("getAboutLogoSafe DriveApp warning: " + err.message);
  }

  return defaultLogo;
}

/**
 * Opens the modern About dialog with larger dimensions.
 */
function openAboutDialog() {
  if (!verifyAppSignature()) {
    SpreadsheetApp.getUi().alert("Peringatan Kritis: Integritas sistem tidak valid. Hak cipta telah dimodifikasi.");
    return;
  }

  var template = HtmlService.createTemplateFromFile('AboutDialog');
  template.info = getAppAuthorInfo();

  var htmlOutput = template.evaluate()
    .setWidth(580)
    .setHeight(620);

  SpreadsheetApp.getUi().showModalDialog(htmlOutput, 'Tentang Pembuat & Instansi');
}
