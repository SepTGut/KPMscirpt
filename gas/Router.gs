// ============================================
// REST API ROUTING & DISPATCHER (Router.gs)
// ============================================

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

    // Strict CSRF Defense: Mutation actions must never be triggered via GET
    var MUTATION_ACTIONS = [
      "createKpm", "archiveKpm", "updateStatus", "adminUpdateStatus",
      "editLatestKpmItems", "saveUser", "toggleUserStatus",
      "stageArrival", "confirmArrivalReceipt", "cleanOrphanedAndTestRows",
      "stageDeparture", "confirmDepartureSecurity", "rejectDepartureSecurity",
      "setupMaterialDb", "setupLogKedatangan"
    ];
    if (MUTATION_ACTIONS.indexOf(action) !== -1) {
      throw { code: "METHOD_NOT_ALLOWED", message: "Aksi mutasi data '" + action + "' wajib menggunakan HTTP POST demi keamanan CSRF." };
    }

    var allowedGetActions = [
      "getMasterData", "getDeliveries", "getMonitoring", "login",
      "getUsersList", "getRecipients", "checkArrivalStatus",
      "checkDepartureStatus", "resolveShortLink", "searchMaterials",
      "getLogKedatangan", "searchLogKedatangan"
    ];
    if (allowedGetActions.indexOf(action) === -1) {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak dikenali atau tidak diizinkan melalui GET." };
    }

    var authInfo = authenticateRequest(params, action);
    var isIT = Boolean(authInfo && authInfo.isIT);

    var responseData;

    if (action === "getMasterData") {
      responseData = getMasterData(isIT);
    } else if (action === "searchMaterials") {
      var q = params.query || params.q || "";
      var limit = parseInt(params.limit || "30", 10);
      responseData = searchMaterialDatabase(q, limit);
    } else if (action === "getLogKedatangan") {
      responseData = getLogKedatanganData(params);
    } else if (action === "searchLogKedatangan") {
      var qLog = params.query || params.q || "";
      var limitLog = parseInt(params.limit || "30", 10);
      responseData = searchLogKedatanganData(qLog, limitLog);
    } else if (action === "resolveShortLink") {
      responseData = resolveShortLink(params, isIT);
    } else if (action === "getRecipients") {
      responseData = getRecipientsList(isIT);
    } else if (action === "getDeliveries") {
      responseData = getAvailableDeliveries(isIT);
    } else if (action === "getMonitoring") {
      var includeArchived = (params.includeArchived === "true");
      var bypassCache = (params.bypassCache === "true" || params.refresh === "true");
      responseData = getKpmMonitoringData(includeArchived, bypassCache, isIT);
    } else if (action === "login") {
      responseData = loginUser(params);
    } else if (action === "getUsersList") {
      responseData = getUsersList(isIT);
    } else if (action === "checkArrivalStatus") {
      responseData = checkArrivalStatus(params, isIT);
    } else if (action === "checkDepartureStatus") {
      responseData = checkDepartureStatus(params, isIT);
    } else {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak dikenali." };
    }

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

  // Actions that write to spreadsheet or modify state require ScriptLock
  var WRITE_ACTIONS = [
    "createKpm", "archiveKpm", "updateStatus", "adminUpdateStatus",
    "editLatestKpmItems", "saveUser", "toggleUserStatus",
    "stageArrival", "confirmArrivalReceipt", "cleanOrphanedAndTestRows",
    "stageDeparture", "confirmDepartureSecurity", "rejectDepartureSecurity",
    "setupMaterialDb", "setupLogKedatangan"
  ];
  var needsLock = WRITE_ACTIONS.indexOf(action) !== -1;

  var lock = null;
  var lockAcquired = false;
  try {
    if (typeof verifyAppSignature !== 'function' || !verifyAppSignature()) {
      throw { code: "SYSTEM_INTEGRITY_VIOLATION", message: "Akses ditolak: Integritas hak cipta dan modul sistem telah dimodifikasi secara tidak sah." };
    }
    var allowedPostActions = ["createKpm", "archiveKpm", "updateStatus", "adminUpdateStatus", "editLatestKpmItems", "getMasterData", "getDeliveries", "getMonitoring", "login", "getUsersList", "saveUser", "toggleUserStatus", "runSystemDiagnostics", "stageArrival", "confirmArrivalReceipt", "getRecipients", "checkArrivalStatus", "resolveShortLink", "cleanOrphanedAndTestRows", "stageDeparture", "confirmDepartureSecurity", "rejectDepartureSecurity", "checkDepartureStatus", "searchMaterials", "setupMaterialDb", "setupLogKedatangan", "getLogKedatangan", "searchLogKedatangan"];
    if (allowedPostActions.indexOf(action) === -1) {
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
    var isIT = Boolean(authInfo && authInfo.isIT);

    var resultData;

    if (action === "createKpm") {
      resultData = validateAndCreateKpm(params);
    } else if (action === "archiveKpm") {
      resultData = archiveKpm(params.nomorKPM);
    } else if (action === "updateStatus") {
      resultData = validateAndUpdateStatus(params);
    } else if (action === "stageArrival") {
      resultData = stageArrival(params);
    } else if (action === "confirmArrivalReceipt") {
      resultData = confirmArrivalReceipt(params);
    } else if (action === "resolveShortLink") {
      resultData = resolveShortLink(params, isIT);
    } else if (action === "adminUpdateStatus") {
      resultData = adminUpdateStatus(params);
    } else if (action === "editLatestKpmItems") {
      resultData = editLatestKpmItems(params);
    } else if (action === "getMasterData") {
      resultData = getMasterData(isIT);
    } else if (action === "searchMaterials") {
      var q = params.query || params.q || "";
      var limit = parseInt(params.limit || "30", 10);
      resultData = searchMaterialDatabase(q, limit);
    } else if (action === "setupMaterialDb") {
      resultData = setupMaterialDatabaseImportRange();
    } else if (action === "setupLogKedatangan") {
      resultData = setupLogKedatanganImportRange();
    } else if (action === "getLogKedatangan") {
      resultData = getLogKedatanganData(params);
    } else if (action === "searchLogKedatangan") {
      var qLogPost = params.query || params.q || "";
      var limitLogPost = parseInt(params.limit || "30", 10);
      resultData = searchLogKedatanganData(qLogPost, limitLogPost);
    } else if (action === "getRecipients") {
      resultData = getRecipientsList(isIT);
    } else if (action === "getDeliveries") {
      resultData = getAvailableDeliveries(isIT);
    } else if (action === "getMonitoring") {
      var includeArchived = (params.includeArchived === "true");
      var bypassCache = (params.bypassCache === "true" || params.refresh === "true");
      resultData = getKpmMonitoringData(includeArchived, bypassCache, isIT);
    } else if (action === "login") {
      resultData = loginUser(params);
    } else if (action === "getUsersList") {
      resultData = getUsersList(isIT);
    } else if (action === "cleanOrphanedAndTestRows") {
      resultData = cleanOrphanedRows();
    } else if (action === "saveUser") {
      resultData = saveUser(params);
    } else if (action === "toggleUserStatus") {
      resultData = toggleUserStatus(params);
    } else if (action === "runSystemDiagnostics") {
      resultData = runSystemDiagnostics();
    } else if (action === "checkArrivalStatus") {
      resultData = checkArrivalStatus(params, isIT);
    } else if (action === "stageDeparture") {
      resultData = stageDeparture(params);
    } else if (action === "confirmDepartureSecurity") {
      resultData = confirmDepartureSecurity(params);
    } else if (action === "rejectDepartureSecurity") {
      resultData = rejectDepartureSecurity(params);
    } else if (action === "checkDepartureStatus") {
      resultData = checkDepartureStatus(params, isIT);
    } else {
      throw { code: "INVALID_REQUEST", message: "Perintah/action '" + action + "' tidak dikenali." };
    }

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
