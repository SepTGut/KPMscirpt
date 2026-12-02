// ============================================
// REST API ROUTING & DISPATCHER (Router.gs)
// ============================================

// ============================================
// SINGLE SOURCE OF TRUTH: ACTION REGISTRY
// ============================================
// Sebelumnya daftar action ditulis 4 kali terpisah (MUTATION_ACTIONS,
// allowedGetActions, WRITE_ACTIONS, allowedPostActions) dan sudah tidak
// konsisten: "getRecipients" ada di GET tapi tidak di MUTATION_ACTIONS,
// sementara beberapa action muncul di POST namun tidak di GET tanpa alasan
// yang terdokumentasi. Satu registry di bawah ini menghilangkan divergensi.

/**
 * Semua action yang valid, beserta sifatnya.
 *   write  : true  -> memodifikasi spreadsheet (wajib POST + ScriptLock)
 *   get    : true  -> boleh dipanggil via HTTP GET
 *   public : true  -> boleh tanpa apiToken (dipakai halaman publik/QR)
 */
var API_ACTIONS = Object.freeze({
  // --- Baca (read-only) ---
  getMasterData:       { write: false, get: true,  public: false },
  getDeliveries:       { write: false, get: true,  public: false },
  getMonitoring:       { write: false, get: true,  public: false },
  getUsersList:        { write: false, get: true,  public: false },
  getRecipients:       { write: false, get: true,  public: true  },
  getLogKedatangan:    { write: false, get: true,  public: false },
  searchMaterials:     { write: false, get: true,  public: false },
  searchLogKedatangan: { write: false, get: true,  public: false },
  checkArrivalStatus:  { write: false, get: true,  public: true  },
  checkDepartureStatus:{ write: false, get: true,  public: true  },
  resolveShortLink:    { write: false, get: true,  public: true  },
  login:               { write: false, get: true,  public: true  },

  // --- Tulis (mutasi) ---
  createKpm:               { write: true, get: false, public: false },
  archiveKpm:              { write: true, get: false, public: false },
  updateStatus:            { write: true, get: false, public: false },
  adminUpdateStatus:       { write: true, get: false, public: false },
  editLatestKpmItems:      { write: true, get: false, public: false },
  saveUser:                { write: true, get: false, public: false },
  toggleUserStatus:        { write: true, get: false, public: false },
  stageArrival:            { write: true, get: false, public: false },
  confirmArrivalReceipt:   { write: true, get: false, public: true  },
  stageDeparture:          { write: true, get: false, public: false },
  confirmDepartureSecurity:{ write: true, get: false, public: true  },
  rejectDepartureSecurity: { write: true, get: false, public: true  },
  cleanOrphanedAndTestRows:{ write: true, get: false, public: false },
  setupMaterialDb:         { write: true, get: false, public: false },
  setupLogKedatangan:      { write: true, get: false, public: false },
  runSystemDiagnostics:    { write: false, get: false, public: false }
});

/** True bila action terdaftar. */
function isKnownAction_(action) {
  return Object.prototype.hasOwnProperty.call(API_ACTIONS, action);
}

/** True bila action memodifikasi data (wajib POST + lock). */
function isWriteAction_(action) {
  return isKnownAction_(action) && API_ACTIONS[action].write === true;
}

/** True bila action boleh dipanggil melalui HTTP GET. */
function isGetAction_(action) {
  return isKnownAction_(action) && API_ACTIONS[action].get === true;
}

/** True bila action boleh diakses tanpa apiToken. */
function isPublicAction_(action) {
  return isKnownAction_(action) && API_ACTIONS[action].public === true;
}

/** Daftar nama action untuk pesan error yang informatif. */
function listActions_(predicate) {
  var out = [];
  for (var name in API_ACTIONS) {
    if (!Object.prototype.hasOwnProperty.call(API_ACTIONS, name)) continue;
    if (!predicate || predicate(API_ACTIONS[name])) out.push(name);
  }
  return out.sort().join(", ");
}

/**
 * Dispatcher tunggal untuk GET dan POST.
 * Menjaga agar perilaku kedua metode tetap identik dan tidak ada action
 * yang terlupa ditangani di salah satu jalur.
 *
 * @param {string} action
 * @param {Object} params
 * @param {Object} authInfo hasil authenticateRequest()
 * @return {*} data respons
 */
function dispatchApiAction_(action, params, authInfo) {
  var isIT = Boolean(authInfo && authInfo.isIT);
  var q = params.query || params.q || "";

  switch (action) {
    // --- Baca ---
    case "getMasterData":         return getMasterData(isIT);
    case "getDeliveries":         return getAvailableDeliveries(isIT);
    case "getRecipients":         return getRecipientsList(isIT);
    case "getUsersList":          return getUsersList(isIT);
    case "getLogKedatangan":      return getLogKedatanganData(params);
    case "searchMaterials":       return searchMaterialDatabase(q, parseInt(params.limit || "30", 10));
    case "searchLogKedatangan":   return searchLogKedatanganData(q, parseInt(params.limit || "30", 10));
    case "resolveShortLink":      return resolveShortLink(params, isIT);
    case "login":                 return loginUser(params);
    case "checkArrivalStatus":    return checkArrivalStatus(params, isIT);
    case "checkDepartureStatus":  return checkDepartureStatus(params, isIT);
    case "getMonitoring":
      return getKpmMonitoringData(
        params.includeArchived === "true",
        params.bypassCache === "true" || params.refresh === "true",
        isIT
      );
    case "runSystemDiagnostics":  return runSystemDiagnostics();

    // --- Tulis ---
    case "createKpm":               return validateAndCreateKpm(params);
    case "archiveKpm":              return archiveKpm(params.nomorKPM);
    case "updateStatus":            return validateAndUpdateStatus(params);
    case "adminUpdateStatus":       return adminUpdateStatus(params);
    case "editLatestKpmItems":      return editLatestKpmItems(params);
    case "saveUser":                return saveUser(params);
    case "toggleUserStatus":        return toggleUserStatus(params);
    case "stageArrival":            return stageArrival(params);
    case "confirmArrivalReceipt":   return confirmArrivalReceipt(params);
    case "stageDeparture":          return stageDeparture(params);
    case "confirmDepartureSecurity":return confirmDepartureSecurity(params);
    case "rejectDepartureSecurity": return rejectDepartureSecurity(params);
    case "cleanOrphanedAndTestRows":return cleanOrphanedRows();
    case "setupMaterialDb":         return setupMaterialDatabaseImportRange();
    case "setupLogKedatangan":      return setupLogKedatanganImportRange();
  }

  throw {
    code: "INVALID_REQUEST",
    message: "Perintah/action '" + action + "' tidak dikenali atau tidak memiliki handler."
  };
}

/**
 * Handles all GET requests with API token authentication.
 * Returns unified { success, action, data, error } envelope.
 */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : "getMonitoring";
  try {
    if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
      throw { code: "SYSTEM_INTEGRITY_VIOLATION", message: "Akses ditolak: Integritas hak cipta dan modul sistem telah dimodifikasi secara tidak sah." };
    }

    var params = (e && e.parameter) ? e.parameter : {};

    if (!isKnownAction_(action)) {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak dikenali." };
    }

    // Strict CSRF Defense: mutation actions must never be triggered via GET
    if (isWriteAction_(action)) {
      throw { code: "METHOD_NOT_ALLOWED", message: "Aksi mutasi data '" + action + "' wajib menggunakan HTTP POST demi keamanan CSRF." };
    }

    if (!isGetAction_(action)) {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak diizinkan melalui GET. Gunakan POST." };
    }

    var authInfo = authenticateRequest(params, action);
    var responseData = dispatchApiAction_(action, params, authInfo);
    return jsonOutput(createSuccessResponse(action, responseData));
  } catch (error) {
    var code = (error && error.code) ? error.code : "SERVER_ERROR";
    var msg = (error && error.message) ? error.message : String(error);
    return jsonOutput(createErrorResponse(action, code, msg));
  }
}

/**
 * Handles all POST requests with token authentication.
 * LockService concurrency protection is applied ONLY to write/mutation actions.
 * Read-only actions (getMonitoring, getMasterData, login, search, etc.) execute
 * without acquiring the lock, preventing reads from blocking behind writes.
 * Returns unified { success, action, data, error } envelope.
 */
function doPost(e) {
  var params = {};
  if (e && e.parameter) {
    for (var k in e.parameter) {
      if (Object.prototype.hasOwnProperty.call(e.parameter, k)) {
        params[k] = e.parameter[k];
      }
    }
  }
  if (e && e.postData && e.postData.contents) {
    var rawBody = String(e.postData.contents).trim();
    if (rawBody.indexOf("{") === 0) {
      try {
        var jsonBody = JSON.parse(rawBody);
        if (jsonBody && typeof jsonBody === "object") {
          for (var jk in jsonBody) {
            if (Object.prototype.hasOwnProperty.call(jsonBody, jk) && params[jk] === undefined) {
              params[jk] = jsonBody[jk];
            }
          }
        }
      } catch (jsonErr) {}
    }
  }
  var action = params.action ? String(params.action).trim() : "";

  // Deduce action if not explicitly supplied
  if (!action) {
    if (params.daftarBarang && !params.editItems) action = "createKpm";
    else if (params.statusKPM && normalizeKpmStatus(params.statusKPM) === KPM_STATUS.SELESAI) action = "archiveKpm";
    else if (params.statusKPM) action = "updateStatus";
    else action = "unknown";
  }

  var needsLock = isWriteAction_(action);

  var lock = null;
  var lockAcquired = false;
  try {
    if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
      throw { code: "SYSTEM_INTEGRITY_VIOLATION", message: "Akses ditolak: Integritas hak cipta dan modul sistem telah dimodifikasi secara tidak sah." };
    }

    if (!isKnownAction_(action)) {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak dikenali." };
    }

    // Only acquire lock for write/mutation actions
    if (needsLock) {
      lock = LockService.getScriptLock();
      lockAcquired = lock.tryLock(15000);
      if (!lockAcquired) {
        throw { code: "CONCURRENCY_ERROR", message: "Server sedang sibuk memproses permintaan lain. Harap coba beberapa saat lagi." };
      }
    }

    var authInfo = authenticateRequest(params, action);
    var resultData = dispatchApiAction_(action, params, authInfo);
    return jsonOutput(createSuccessResponse(action, resultData));
  } catch (error) {
    var code = (error && error.code) ? error.code : "SERVER_ERROR";
    var msg = (error && error.message) ? error.message : String(error);
    return jsonOutput(createErrorResponse(action, code, msg));
  } finally {
    if (lockAcquired && lock) {
      try {
        lock.releaseLock();
      } catch (lockErr) {
        Logger.log("lock.releaseLock error: " + lockErr);
      }
    }
  }
}
