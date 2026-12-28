---
aliases:
  - KPM Flow Diagrams
  - System Architecture and Process Flows
tags:
  - kpm-line-feeding
  - flow-diagram
  - architecture
  - mermaid
version: v8.0.0 / v1P-PROD
updated: 2026-12-22
---

# KPM Line Feeding — System Flow Diagrams

> [!abstract]- Diagram Index
>
> 1. [[#1. Master System Architecture]]
> 2. [[#2. End-to-End KPM Operational Flow]]
> 3. [[#3. KPM Status State Machine]]
> 4. [[#4. Gate Out and Recipient Handover Sequence]]
> 5. [[#5. Authentication and RBAC]]
> 6. [[#6. HTTP Request Pipeline]]
> 7. [[#7. Data Persistence and ShortLink Resolution]]
> 8. [[#8. GPS Telemetry and Mobile Offline Queue]]
> 9. [[#9. Spreadsheet Automation]]
> 10. [[#10. DevOps and Integrity Seal]]

## 1. Master System Architecture

```mermaid
flowchart TD
    classDef admin fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef driver fill:#065f46,stroke:#34d399,stroke-width:2px,color:#ffffff
    classDef checker fill:#854d0e,stroke:#fbbf24,stroke-width:2px,color:#ffffff
    classDef recipient fill:#831843,stroke:#f472b6,stroke-width:2px,color:#ffffff
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef proxy fill:#155e75,stroke:#22d3ee,stroke-width:2px,color:#ffffff
    classDef storage fill:#1f2937,stroke:#9ca3af,stroke-width:2px,color:#ffffff
    classDef firebase fill:#7c2d12,stroke:#fb923c,stroke-width:2px,color:#ffffff

    subgraph sg_client["Client Layer"]
        WEB_ADMIN["Web Portal Admin<br/>AdminCreatePanel, AdminMonitoringPanel,<br/>LiveTrackingMap, UserManagementPanel, TutorialPanel"]:::admin
        WEB_DRIVER["Web Portal Driver<br/>DriverDeliveryPanel"]:::driver
        WEB_CHECKER["Public Checker Page<br/>CheckerVerifyPanel"]:::checker
        WEB_RECIP["Public Recipient Page<br/>RecipientConfirmPanel"]:::recipient
        APK["Android Driver App<br/>Capacitor 7 + Vue 3<br/>CapacitorHttp, imageCompressor, IndexedDB queue"]:::driver
        SHEET_UI["Google Sheets UI<br/>Menu KPM, PrintKPM.html, PrintUserQR.html,<br/>MasterKPM.html, SearchBarDialog.html"]:::admin
    end

    subgraph sg_edge["Edge and Realtime Layer"]
        VERCEL["Vercel Serverless Proxy<br/>apps/web/api/index.js<br/>30s max, 1MB cap"]:::proxy
        DOCKER["Docker Node Server<br/>apps/web/server.mjs :3000<br/>static SPA + api proxy, 100 req/min"]:::proxy
        FB["Firebase RTDB<br/>active_tracking, short_links, rejections"]:::firebase
    end

    subgraph sg_backend["Backend Core - Google Apps Script V8"]
        ROUTER["Router.gs<br/>doGet, doPost, API_ACTIONS, LockService"]:::backend
        ABOUT["About.gs<br/>verifyAppSignature SHA-256 seal"]:::backend
        AUTH["Auth.gs<br/>4-tier RBAC, CacheService rate limit,<br/>Logger audit, cleanupUnusedScriptProperties, ST master"]:::backend
        ACTION["KpmAction.gs<br/>create, stage, gate, receipt, archive"]:::backend
        MONITOR["KpmMonitor.gs<br/>chunked cache, grouping, test cloaking"]:::backend
        SHORT["ShortLink.gs"]:::backend
        STORE["Storage.gs<br/>Drive upload"]:::backend
        GPSGS["Gps.gs<br/>T.Log archive, Firebase config"]:::backend
        KPMN["KPMn.gs + Code.gs + FixFormat.gs<br/>onOpen, onEdit, print, dynamic year, CDN logo"]:::backend
        SEARCH["SearchBar.gs + RowFilter.gs"]:::backend
    end

    subgraph sg_data["Persistence Layer"]
        SHEETS["Google Workbook<br/>Lf Monitor A-AB, Users, Penerima,<br/>T.Log, ShortLinks, DataBase, Log Kedatangan"]:::storage
        EXT["External Spreadsheet<br/>Material DB + Kedatangan Log via IMPORTRANGE"]:::storage
        DRIVE["Google Drive<br/>Bukti_Pengiriman_KPM"]:::storage
        CACHE["ScriptCache + Script/Document Properties"]:::storage
    end

    WEB_ADMIN -->|"POST/GET /api"| VERCEL
    WEB_ADMIN -->|"POST/GET /api local"| DOCKER
    WEB_DRIVER --> VERCEL
    WEB_CHECKER --> VERCEL
    WEB_RECIP --> VERCEL
    APK -->|"direct HTTPS + driver token"| ROUTER
    APK -->|"PUT GPS every 10s"| FB
    WEB_DRIVER -->|"PUT GPS every 10s"| FB
    WEB_ADMIN -->|"poll every 3s"| FB
    VERCEL -->|"HTTPS + injected token"| ROUTER
    DOCKER -->|"HTTPS + injected token"| ROUTER
    SHEET_UI -->|"google.script.run"| KPMN
    SHEET_UI --> SEARCH
    ROUTER --> ABOUT
    ROUTER --> AUTH
    ROUTER --> ACTION
    ROUTER --> MONITOR
    ROUTER --> SHORT
    ACTION --> STORE
    ACTION --> GPSGS
    ACTION -->|"rejections audit"| FB
    SHORT -->|"short_links"| FB
    ACTION --> SHEETS
    MONITOR --> SHEETS
    KPMN --> SHEETS
    SEARCH --> SHEETS
    GPSGS --> SHEETS
    SHORT --> SHEETS
    STORE --> DRIVE
    SHEETS --- EXT
    ACTION --> CACHE
    MONITOR --> CACHE
    SEARCH --> CACHE
    AUTH --> CACHE
```

## 2. End-to-End KPM Operational Flow

```mermaid
flowchart TD
    classDef admin fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef driver fill:#065f46,stroke:#34d399,stroke-width:2px,color:#ffffff
    classDef checker fill:#854d0e,stroke:#fbbf24,stroke-width:2px,color:#ffffff
    classDef recipient fill:#831843,stroke:#f472b6,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff
    classDef firebase fill:#7c2d12,stroke:#fb923c,stroke-width:2px,color:#ffffff

    subgraph sg_p1["Phase 1 - Create and Print - Admin or PPIC"]
        P1A{"Entry channel"}:::decision
        P1B["Web AdminCreatePanel<br/>POST createKpm"]:::admin
        P1C["Manual entry in Lf Monitor<br/>onEdit auto-fills NO, date, No LF, Item"]:::admin
        P1D["sanitizeSpreadsheetInput<br/>lookup material in DataBase"]:::admin
        P1E["Assign 3-digit No LF<br/>001/PPO/LF/IX/2026"]:::admin
        P1F["Batch setValues to Lf Monitor<br/>Status = 'Baru Dibuat'"]:::admin
        P1G["Menu: Cetak KPM, printKpmM<br/>15 items per page, Letter landscape"]:::admin
        P1H["Triple QR on sheet<br/>QR1 Tracking, QR2 Gate /s/sNNN, QR3 Recipient /r/kNNN"]:::admin
        P1I["Status = 'Belum Berangkat'"]:::admin
        P1A -->|"web"| P1B --> P1D
        P1A -->|"sheet"| P1C --> P1D
        P1D --> P1E --> P1F --> P1G --> P1H --> P1I
    end

    subgraph sg_p2["Phase 2 - Stage Departure - Driver"]
        P2A["GET getDeliveries<br/>list active KPM"]:::driver
        P2B{"Single or Batch"}:::decision
        P2C["Select one KPM"]:::driver
        P2D["Pilih Semua - multi KPM in one truck"]:::driver
        P2E["Enter driver name + optional cargo photo + GPS"]:::driver
        P2F["POST stageDeparture<br/>photo to Drive"]:::driver
        P2G["ScriptCache STAGED_DEPARTURE per KPM<br/>+ STAGED_BATCH, TTL 30 min"]:::driver
        P2H["Waiting modal<br/>poll checkDepartureStatus"]:::driver
        P2A --> P2B
        P2B -->|"single"| P2C --> P2E
        P2B -->|"batch"| P2D --> P2E
        P2E --> P2F --> P2G --> P2H
    end

    subgraph sg_p3["Phase 3 - Gate Out Inspection - Checker, no login"]
        P3A["Scan QR2 -> resolveShortLink<br/>CheckerVerifyPanel loads KPM"]:::checker
        P3B["Auto-detect batch from batchItems"]:::checker
        P3C{"Cargo matches document?"}:::decision
        P3R["Enter reason<br/>POST rejectDepartureSecurity"]:::danger
        P3R2["Clear STAGED, set REJECTED_DEPARTURE 30 min<br/>audit to Firebase /rejections"]:::danger
        P3R3["Driver sees reason<br/>warehouse fixes cargo, status stays 'Belum Berangkat'"]:::danger
        P3OK["POST confirmDepartureSecurity<br/>confirmBatch true or single"]:::checker
        P3OK2["validateAndUpdateStatus 'Jalan'<br/>write driver, departure time, photo, GPS link"]:::checker
        P3OK3["CONFIRMED_DEPARTURE cache 10 min<br/>driver modal closes"]:::checker
        P3A --> P3B --> P3C
        P3C -->|"no"| P3R --> P3R2 --> P3R3
        P3C -->|"yes"| P3OK --> P3OK2 --> P3OK3
    end

    subgraph sg_p4["Phase 4 - Transit - Driver and Admin"]
        P4A["Open Google Maps route to workshop"]:::driver
        P4B["watchPosition ping Firebase active_tracking every 10s"]:::firebase
        P4C["Admin LiveTrackingMap polls every 3s<br/>truck marker, breadcrumb, workshops"]:::admin
        P4A --> P4B --> P4C
    end

    subgraph sg_p5["Phase 5 - Arrival and Handover - Driver and Recipient"]
        P5A["Driver arrives, photo + GPS<br/>POST stageArrival"]:::driver
        P5B["STAGED_ARRIVAL cache 30 min<br/>show QR3, poll checkArrivalStatus"]:::driver
        P5C["Recipient scans QR3 -> resolveShortLink<br/>RecipientConfirmPanel, no login"]:::recipient
        P5D["GET getRecipients<br/>pick name or custom name + optional photo"]:::recipient
        P5E["POST confirmArrivalReceipt<br/>upload Foto Diterima"]:::recipient
        P5F["validateAndUpdateStatus 'Tiba'<br/>duration, route link, arrival time, receiver cols"]:::success
        P5G["Append to T.Log<br/>CONFIRMED_ARRIVAL cache 10 min"]:::success
        P5H["Driver stops GPS<br/>DELETE active_tracking, success screen"]:::success
        P5A --> P5B --> P5C --> P5D --> P5E --> P5F --> P5G --> P5H
    end

    subgraph sg_p6["Phase 6 - Monitor and Archive - Admin"]
        P6A["AdminMonitoringPanel board"]:::admin
        P6B["Optional editLatestKpmItems before departure"]:::admin
        P6C["POST archiveKpm -> 'Selesai'"]:::success
        P6A --> P6B
        P6A --> P6C
    end

    P1I --> P2A
    P2H --> P3A
    P3R3 -->|"re-stage"| P2E
    P3OK3 --> P4A
    P4C --> P5A
    P5G --> P6A
```

## 3. KPM Status State Machine

```mermaid
stateDiagram-v2
    [*] --> BaruDibuat : createKpm

    BaruDibuat : Baru Dibuat - BARU_DIBUAT - 0 percent
    BaruDibuat --> BelumBerangkat : print and ready

    state BelumBerangkat {
        [*] --> Idle
        Idle --> StagedDeparture : stageDeparture - cache 30 min
        StagedDeparture --> RejectedDeparture : rejectDepartureSecurity - cache 30 min + Firebase rejections
        RejectedDeparture --> StagedDeparture : driver re-stages
        RejectedDeparture --> Idle : cache expires
        StagedDeparture --> Idle : cache expires
    }

    BelumBerangkat --> Jalan : confirmDepartureSecurity or updateStatus from APK

    state Jalan {
        [*] --> LiveGps
        LiveGps : Live GPS ping to Firebase every 10s
        LiveGps --> StagedArrival : stageArrival - cache 30 min
        StagedArrival --> LiveGps : cache expires
    }

    Jalan --> Tiba : confirmArrivalReceipt or updateStatus from APK
    Tiba --> Selesai : archiveKpm

    note right of Jalan
        BERANGKAT - 50 percent
        GPS link in column Z
    end note

    note right of Tiba
        TIBA - 100 percent
        duration calc, route link,
        T.Log archive, Firebase DELETE
    end note

    Selesai --> [*]

    Jalan --> Override : adminUpdateStatus
    Tiba --> Override : adminUpdateStatus
    BelumBerangkat --> Override : adminUpdateStatus
    Override : Only Super Admin and IT - Admin and Driver get FORBIDDEN
```

## 4. Gate Out and Recipient Handover Sequence

```mermaid
sequenceDiagram
    autonumber
    actor DRV as Driver Web or APK
    actor CHK as Checker Gate
    actor RCP as Recipient Workshop
    participant PX as Proxy Vercel or Docker
    participant GAS as GAS Router + KpmAction
    participant CA as ScriptCache
    participant SD as Sheets and Drive
    participant FB as Firebase RTDB

    Note over DRV,FB: Departure staging
    DRV->>PX: POST stageDeparture single or batch + photo
    PX->>GAS: forward with driver token
    GAS->>SD: uploadProofPhoto to Drive
    GAS->>CA: put STAGED_DEPARTURE per KPM, TTL 30 min
    GAS-->>DRV: staged true
    loop until confirmed or rejected
        DRV->>GAS: GET checkDepartureStatus
        GAS->>CA: read CONFIRMED, REJECTED, STAGED
        GAS-->>DRV: status
    end

    Note over CHK,FB: Gate inspection via QR2
    CHK->>GAS: GET resolveShortLink sNNN
    GAS->>FB: GET short_links
    FB-->>GAS: nomorKPM
    GAS-->>CHK: KPM + batchItems
    alt Reject
        CHK->>GAS: POST rejectDepartureSecurity + reason
        GAS->>CA: remove STAGED, put REJECTED 30 min
        GAS->>FB: PUT rejections per KPM
        GAS-->>DRV: reason delivered on next poll
    else Approve
        CHK->>GAS: POST confirmDepartureSecurity confirmBatch
        GAS->>CA: read STAGED_DEPARTURE
        GAS->>SD: validateAndUpdateStatus to Jalan
        GAS->>CA: put CONFIRMED_DEPARTURE 10 min
        GAS-->>CHK: batch approved
        GAS-->>DRV: confirmed on next poll
    end

    Note over DRV,FB: Transit
    loop every 10s while Jalan
        DRV->>FB: PUT active_tracking per KPM
    end

    Note over DRV,FB: Arrival staging
    DRV->>GAS: POST stageArrival + photo + GPS
    GAS->>SD: upload photo to Drive
    GAS->>CA: put STAGED_ARRIVAL 30 min
    loop until receipt confirmed
        DRV->>GAS: GET checkArrivalStatus
        GAS->>CA: read CONFIRMED_ARRIVAL
    end

    Note over RCP,FB: Recipient handover via QR3
    RCP->>GAS: GET resolveShortLink kNNN
    RCP->>GAS: GET getRecipients
    RCP->>GAS: POST confirmArrivalReceipt + name + photo
    GAS->>SD: upload Foto Diterima
    GAS->>SD: validateAndUpdateStatus to Tiba, write cols U to AB
    GAS->>SD: append T.Log
    GAS->>CA: invalidate monitoring + bump SearchBar generation
    GAS->>CA: put CONFIRMED_ARRIVAL 10 min
    GAS-->>RCP: receipt confirmed
    GAS-->>DRV: confirmed on next poll
    DRV->>FB: DELETE active_tracking
```

## 5. Authentication and RBAC

```mermaid
flowchart TD
    classDef proxy fill:#155e75,stroke:#22d3ee,stroke-width:2px,color:#ffffff
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff
    classDef admin fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff

    subgraph sg_router["Vue Router beforeEach"]
        R1["Navigation start"]:::admin
        R2["loadSavedSession<br/>localStorage or sessionStorage, 7 day expiry"]:::admin
        R3{"Query has qrAuth or auth?"}:::decision
        R4["authStore.loginWithQr"]:::admin
        R5{"QR login OK?"}:::decision
        R6{"Master token pattern?<br/>ST_SECRET_MASTER_TOKEN / ST_SECRET_TOKEN"}:::decision
        R7["Layer 3: router emergency bypass<br/>getItMasterSession -> /kpm"]:::success
        R8["Redirect /login with error"]:::danger
        R9{"Route requiresAuth?"}:::decision
        R10{"Session exists?"}:::decision
        R11["Redirect /login?redirect=..."]:::danger
        R12{"IT user?"}:::decision
        R13{"Route is /kpm/users and not canManageUsers?"}:::decision
        R14["Redirect /kpm"]:::danger
        R15["Allow navigation"]:::success
        R1 --> R2 --> R3
        R3 -->|"yes"| R4 --> R5
        R5 -->|"yes"| R15
        R5 -->|"no"| R6
        R6 -->|"yes"| R7
        R6 -->|"no"| R8
        R3 -->|"no"| R9
        R9 -->|"no, public route"| R15
        R9 -->|"yes"| R10
        R10 -->|"no"| R11
        R10 -->|"yes"| R12
        R12 -->|"yes"| R15
        R12 -->|"no"| R13
        R13 -->|"yes"| R14
        R13 -->|"no"| R15
    end

    subgraph sg_login["Login entry paths"]
        L1["Username + PIN<br/>3 fails -> 20s client cooldown"]:::admin
        L2["Google Sign-In<br/>googleEmail"]:::admin
        L3["QR ID card token<br/>kpm_usr_*, kpm_st_*, st_*"]:::admin
        L4["requestApi action login"]:::admin
        L1 --> L4
        L2 --> L4
        L3 --> L4
    end

    subgraph sg_master["3-layer IT master guarantee"]
        M1{"Proxy: master credential or token?"}:::decision
        M2["Layer 1: proxy returns IT session JSON<br/>without calling GAS"]:::proxy
        M3["Forward to GAS loginUser"]:::proxy
        M4{"API call failed?"}:::decision
        M5["Layer 2: auth store verifies SHA-256 hash<br/>builds getItMasterSession client-side"]:::success
        M6["Normal session from GAS"]:::success
        L4 --> M1
        M1 -->|"yes"| M2
        M1 -->|"no"| M3 --> M4
        M4 -->|"yes + master hash"| M5
        M4 -->|"no"| M6
    end

    subgraph sg_gas["GAS loginUser & CacheService Rate Limit"]
        G1{"Master token in Script Property<br/>ST_SECRET_TOKEN or built-in list?"}:::decision
        G2["Return IT perms + admin token<br/>(bypass rate-limit keys)"]:::success
        G3{"CacheService rate limit<br/>5 per 15 min exceeded?"}:::decision
        G4["RATE_LIMITED + Logger.log LOGIN_AUDIT"]:::danger
        G5["Match Users sheet by QR token, PIN, or email<br/>skip ST and IT rows"]:::backend
        G6{"Account Aktif?"}:::decision
        G7["ACCOUNT_INACTIVE"]:::danger
        G8["Clear rate-limit cache + buildRolePermissions"]:::success
        M3 --> G1
        G1 -->|"yes"| G2
        G1 -->|"no"| G3
        G3 -->|"yes"| G4
        G3 -->|"no"| G5 --> G6
        G6 -->|"no"| G7
        G6 -->|"yes"| G8
    end

    subgraph sg_auth["authenticateRequest per API call"]
        A1{"Action is login?"}:::decision
        A2["Guest allowed"]:::success
        A3{"Public action and no token?"}:::decision
        A4["Fallback to DRIVER_TOKEN"]:::backend
        A5{"Token matches ADMIN, DRIVER or master?"}:::decision
        A6["UNAUTHORIZED"]:::danger
        A7["Role lookup from Users sheet<br/>never trust client authRole"]:::backend
        A8{"Action permission check"}:::decision
        A9["FORBIDDEN"]:::danger
        A10["Dispatch action"]:::success
        A1 -->|"yes"| A2
        A1 -->|"no"| A3
        A3 -->|"yes"| A4 --> A5
        A3 -->|"no"| A5
        A5 -->|"no"| A6
        A5 -->|"yes"| A7 --> A8
        A8 -->|"denied"| A9
        A8 -->|"allowed"| A10
    end

    subgraph sg_rbac["Role capability ladder"]
        T1["IT: all + runSystemDiagnostics"]:::success
        T2["Super Admin: adminUpdateStatus, user mgmt,<br/>cleanOrphanedAndTestRows, mode switch"]:::admin
        T3["Admin: createKpm, archiveKpm, getMonitoring,<br/>editLatestKpmItems, status override LOCKED"]:::admin
        T4["Driver: getDeliveries, stageDeparture,<br/>stageArrival, updateStatus"]:::admin
        T1 --> T2 --> T3 --> T4
    end

    A10 --> T1
```

## 6. HTTP Request Pipeline

```mermaid
flowchart TD
    classDef client fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef proxy fill:#155e75,stroke:#22d3ee,stroke-width:2px,color:#ffffff
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff

    subgraph sg_c["Client - useApi.js requestApi"]
        C1["Component calls requestApi"]:::client
        C2{"GET and fresh cache hit?<br/>masterData 1h, monitoring 10s,<br/>deliveries 10s, shortLink 5m"}:::decision
        C3{"Identical request in flight?"}:::decision
        C4["Reuse in-flight promise"]:::client
        C5["Inject authRole, authUsername, apiToken, isIT<br/>fetch /api with 30s AbortController"]:::client
        C6{"Failed?"}:::decision
        C7{"GET and retries left?"}:::decision
        C8["Backoff 1s, 2s, 4s then retry"]:::client
        C9{"Write while offline?"}:::decision
        C10["enqueueOffline<br/>replay 2s after online event"]:::client
        C11["Throw error to UI"]:::danger
        C12["Cache GET result, return data"]:::success
        C1 --> C2
        C2 -->|"hit"| C12
        C2 -->|"miss"| C3
        C3 -->|"yes"| C4 --> C12
        C3 -->|"no"| C5 --> C6
        C6 -->|"no"| C12
        C6 -->|"yes"| C7
        C7 -->|"yes"| C8 --> C5
        C7 -->|"no"| C9
        C9 -->|"yes"| C10
        C9 -->|"no"| C11
    end

    subgraph sg_p["Proxy - api/index.js and server.mjs"]
        P1["CORS allowlist + security headers<br/>CSP, HSTS, X-Frame-Options"]:::proxy
        P2{"Preflight OPTIONS?"}:::decision
        P3["204 response"]:::proxy
        P4{"Rate limit over 100 per min<br/>or body over 1MB?"}:::decision
        P5["429 or 413"]:::danger
        P6{"action login with master secret?"}:::decision
        P7["Instant IT session JSON"]:::success
        P8["Pick token by authRole<br/>driver -> DRIVER_TOKEN else ADMIN_TOKEN"]:::proxy
        P9["Forward to GAS, 28s timeout, follow redirects"]:::proxy
        P10{"Body is JSON?"}:::decision
        P11["502 PROXY_ERROR"]:::danger
        P12["Set Cache-Control<br/>masterData s-maxage 3600,<br/>monitoring and deliveries s-maxage 6,<br/>else no-store"]:::proxy
        C5 --> P1 --> P2
        P2 -->|"yes"| P3
        P2 -->|"no"| P4
        P4 -->|"yes"| P5
        P4 -->|"no"| P6
        P6 -->|"yes"| P7
        P6 -->|"no"| P8 --> P9 --> P10
        P10 -->|"no"| P11
        P10 -->|"yes"| P12
    end

    subgraph sg_g["GAS Router.gs"]
        G1["doGet or doPost<br/>parse query, form and JSON body"]:::backend
        G2{"verifyAppSignature OK?"}:::decision
        G3["SYSTEM_INTEGRITY_VIOLATION"]:::danger
        G4{"isKnownAction in API_ACTIONS?"}:::decision
        G5["INVALID_REQUEST"]:::danger
        G6{"Write action via GET?"}:::decision
        G7["METHOD_NOT_ALLOWED - CSRF defense"]:::danger
        G8{"Write action via POST?"}:::decision
        G9["LockService tryLock 15s"]:::backend
        G10{"Lock acquired?"}:::decision
        G11["CONCURRENCY_ERROR"]:::danger
        G12["authenticateRequest"]:::backend
        G13["dispatchApiAction_ switch"]:::backend
        G14["Envelope success, action, data, error"]:::success
        G15["finally releaseLock"]:::backend
        P9 --> G1 --> G2
        G2 -->|"no"| G3
        G2 -->|"yes"| G4
        G4 -->|"no"| G5
        G4 -->|"yes"| G6
        G6 -->|"yes"| G7
        G6 -->|"no"| G8
        G8 -->|"yes"| G9 --> G10
        G10 -->|"no"| G11
        G10 -->|"yes"| G12
        G8 -->|"no, reads skip lock"| G12
        G12 --> G13 --> G14 --> G15
    end

    P12 --> C12
    G14 -.->|"response"| P10
```

## 7. Data Persistence and ShortLink Resolution

```mermaid
flowchart LR
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef storage fill:#1f2937,stroke:#9ca3af,stroke-width:2px,color:#ffffff
    classDef firebase fill:#7c2d12,stroke:#fb923c,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff

    subgraph sg_a["A - Monitoring read with cache"]
        A1["getKpmMonitoringData"]:::backend
        A2{"bypassCache or refresh true?"}:::decision
        A3["Read chunked ScriptCache<br/>90KB chunks, TTL 30s<br/>MONITORING and IT variants"]:::storage
        A4{"Cache hit?"}:::decision
        A5["Read Lf Monitor row 10+ cols A-AB<br/>getDisplayValues + getFormulas, 2 batch calls"]:::storage
        A6["Single pass: extract hyperlinks X Y Z AB,<br/>group child rows by lastSeenKpm,<br/>normalize status, isTestRecord cloaking"]:::backend
        A7["Bounded slice write-back of child row status"]:::storage
        A8["Reverse list, newest first, isLatest"]:::backend
        A9["putMonitoringCache"]:::storage
        A10["Return list"]:::success
        A1 --> A2
        A2 -->|"yes"| A5
        A2 -->|"no"| A3 --> A4
        A4 -->|"hit"| A10
        A4 -->|"miss"| A5
        A5 --> A6 --> A7 --> A8 --> A9 --> A10
    end

    subgraph sg_b["B - Write path"]
        B1["Mutation action under ScriptLock"]:::backend
        B2["sanitizeSpreadsheetInput<br/>prefix quote on = + - @ tab CR"]:::backend
        B3{"Photo supplied?"}:::decision
        B4["uploadProofPhoto<br/>MIME allowlist jpeg, png, webp<br/>size under 7MB base64"]:::backend
        B5["Cached Drive folder 6h<br/>trash older KPM_Status duplicates<br/>create file, share anyone with link"]:::storage
        B6["Single batch setValues<br/>no single cell loops"]:::storage
        B7{"Status is Tiba?"}:::decision
        B8["appendTLogRecord to T.Log"]:::storage
        B9["invalidateMonitoringCache"]:::backend
        B10["Bump SearchBar generation SB_GEN"]:::backend
        B1 --> B2 --> B3
        B3 -->|"yes"| B4 --> B5 --> B6
        B3 -->|"no"| B6
        B6 --> B7
        B7 -->|"yes"| B8 --> B9
        B7 -->|"no"| B9
        B9 --> B10
    end

    subgraph sg_c["C - ShortLink create and resolve"]
        C1["Print KPM<br/>createShortRecipientLink and createShortSecurityLink"]:::backend
        C2["shortId from KPM sequence<br/>kNNN recipient, sNNN security"]:::backend
        C3["PUT Firebase short_links"]:::firebase
        C4["Save to hidden ShortLinks sheet"]:::storage
        C5["URL = getWebAppBaseUrl + /r/ or /s/ + shortId"]:::success
        C1 --> C2 --> C3
        C2 --> C4
        C3 --> C5
        R1["resolveShortLink shortId"]:::backend
        R2{"Tier 1: Firebase has it?"}:::decision
        R3{"Tier 2: ShortLinks sheet has it?"}:::decision
        R4{"Tier 3: scan Lf Monitor sequence matches?"}:::decision
        R5["NOT_FOUND"]:::danger
        R6["Return nomorKPM + source"]:::success
        R1 --> R2
        R2 -->|"yes"| R6
        R2 -->|"no"| R3
        R3 -->|"yes"| R6
        R3 -->|"no"| R4
        R4 -->|"yes"| R6
        R4 -->|"no"| R5
    end
```

## 8. GPS Telemetry and Mobile Offline Queue

```mermaid
flowchart TD
    classDef driver fill:#065f46,stroke:#34d399,stroke-width:2px,color:#ffffff
    classDef admin fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef firebase fill:#7c2d12,stroke:#fb923c,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff

    subgraph sg_mobile["Mobile APK status update"]
        M1["Driver taps action on DeliveryCard"]:::driver
        M2["CameraModal photo<br/>imageCompressor canvas resize 960px, jpeg 0.7"]:::driver
        M3["getCurrentCoordinates for GPS stamp"]:::driver
        M4{"Online?"}:::decision
        M5{"Capacitor.isNativePlatform?"}:::decision
        M6["CapacitorHttp OS-level request<br/>bypasses WebView CORS"]:::driver
        M7["fetch fallback"]:::driver
        M8["POST updateStatus directly to GAS"]:::backend
        M9["enqueueUpdate to IndexedDB<br/>kpm_driver_db / pending_updates"]:::danger
        M10["OfflineQueueModal shows pending count"]:::driver
        M11["On reconnect replay queue<br/>removePendingUpdate on success"]:::driver
        M12["Refresh task list"]:::success
        M1 --> M2 --> M3 --> M4
        M4 -->|"yes"| M5
        M5 -->|"native"| M6 --> M8
        M5 -->|"browser"| M7 --> M8
        M4 -->|"no or network error"| M9 --> M10 --> M11 --> M8
        M8 --> M12
    end

    subgraph sg_gps["Live GPS streaming"]
        G1["Task list has status Jalan"]:::driver
        G2["startLiveTracking<br/>watchPosition high accuracy"]:::driver
        G3{"10s since last ping?"}:::decision
        G4["Build payload: kpmId, driver, origin, destination,<br/>lat, lng, accuracy, speedKmh, heading"]:::driver
        G5["PUT active_tracking/safeKpmKey.json"]:::firebase
        G6{"Rules validate?<br/>writeKey over 10 chars, lat -90..90,<br/>lng -180..180, speed 0..300"}:::decision
        G7["Write rejected"]:::danger
        G8["Node stored"]:::firebase
        G9{"KPM became Tiba?"}:::decision
        G10["stopLiveTracking<br/>DELETE active_tracking node"]:::success
        G1 --> G2 --> G3
        G3 -->|"no, skip"| G2
        G3 -->|"yes"| G4 --> G5 --> G6
        G6 -->|"no"| G7
        G6 -->|"yes"| G8 --> G9
        G9 -->|"no"| G2
        G9 -->|"yes"| G10
    end

    subgraph sg_radar["Admin live radar"]
        R1["LiveTrackingMap initMap Leaflet"]:::admin
        R2["Poll active_tracking.json every 3s"]:::admin
        R3["Render rotated truck icon by heading,<br/>pulse ring, breadcrumb polyline, popup"]:::admin
        R4["Fixed workshop markers<br/>Candi Sewu, Tiron, Sukosari, Remul"]:::admin
        R1 --> R2 --> R3
        R1 --> R4
    end

    G8 -.-> R2
    M8 -.->|"Tiba: GAS builds origin to destination route link in col Z"| G9
```

## 9. Spreadsheet Automation

```mermaid
flowchart TD
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef storage fill:#1f2937,stroke:#9ca3af,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff
    classDef admin fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff

    subgraph sg_a["A - onOpen and onEdit"]
        A1["Spreadsheet opened"]:::admin
        A2{"verifyAppSignature?"}:::decision
        A3["Menus not registered"]:::danger
        A4["Register Menu KPM and Baris Terakhir menus"]:::success
        A5["Cell edited"]:::admin
        A6{"verifyAppSignature?"}:::decision
        A7["Bump SearchBar cache generation"]:::backend
        A8{"Which sheet?"}:::decision
        A9["Users: ensureUserQrCodes<br/>generate QR token + IMAGE formula"]:::backend
        A10{"Edit range"}:::decision
        A11["Bulk: wipe metadata of rows with no material<br/>single setValues"]:::backend
        A12["Single row in memory:<br/>auto NO, Post Date, No LF increment,<br/>Item sequence, group metadata sync"]:::backend
        A13["setValues + invalidateMonitoringCache"]:::storage
        A15["FixFormat.gs: resolveExpectedYearForRow_<br/>dynamic year + 3-digit No LF normalization"]:::backend
        A16["Auth.gs: cleanupUnusedScriptProperties<br/>purges legacy LOGIN_AUDIT_* / LOGIN_RATE_LIMIT_*"]:::backend
        A1 --> A2
        A2 -->|"no"| A3
        A2 -->|"yes"| A4
        A5 --> A6
        A6 -->|"no"| A3
        A6 -->|"yes"| A7 --> A8
        A8 -->|"Users"| A9
        A8 -->|"Lf Monitor row 10+"| A10
        A8 -->|"other"| A14["Ignore"]:::storage
        A10 -->|"multi row"| A11 --> A13
        A10 -->|"one row"| A12 --> A13
    end

    subgraph sg_b["B - Month Row Filter LIFO"]
        B1["Run collapseOldestMonth in Apps Script editor"]:::admin
        B2["Batch read col B Post Date<br/>Date object, dd/MM/yyyy HH:mm:ss, ISO"]:::storage
        B3["Skip dateless rows and already collapsed months"]:::backend
        B4{"Any month left?"}:::decision
        B5["Notify nothing to collapse"]:::storage
        B6["Pick oldest month by year*12 + month"]:::backend
        B7["toContiguousRanges then hideRows per range"]:::backend
        B8["Push record on stack<br/>COLLAPSED_MONTH_RANGES_V1 in Document Properties"]:::storage
        B9["Run expandCollapsedMonth"]:::admin
        B10["Pop last stack entry"]:::backend
        B11["showRows for that range"]:::backend
        B1 --> B2 --> B3 --> B4
        B4 -->|"no"| B5
        B4 -->|"yes"| B6 --> B7 --> B8
        B9 --> B10 --> B11
    end

    subgraph sg_c["C - Search Bar v4"]
        C1["Menu or Ctrl+Alt+Shift+5<br/>read keyword from J4:L5"]:::admin
        C2["Read SB_GEN generation"]:::backend
        C3{"Index in ScriptCache?<br/>v4, 90KB chunks, TTL 300s"}:::decision
        C4["Build compact index<br/>skip cols X Y Z AB, 28-char bitmask, month key"]:::backend
        C5["resolveSearchMonthScope<br/>drop collapsed months, keep latest 3,<br/>keep dateless rows, fallback newest if all collapsed"]:::backend
        C6{"Scoped rows at most 3000?"}:::decision
        C7["Embed clientIndexJson in dialog<br/>0 round-trip fuzzy search in browser"]:::success
        C8["Hybrid mode<br/>google.script.run.searchKpmRows about 250ms each"]:::backend
        C9{"User clicks Cari semua arsip?"}:::decision
        C10["Server scans all rows including collapsed"]:::backend
        C11["User picks result -> goToSearchRow"]:::admin
        C12{"Row hidden?"}:::decision
        C13["Unhide row"]:::backend
        C14["Scroll and select row"]:::success
        C1 --> C2 --> C3
        C3 -->|"hit"| C5
        C3 -->|"miss"| C4 --> C5
        C5 --> C6
        C6 -->|"yes"| C7
        C6 -->|"no"| C8
        C7 --> C9
        C8 --> C9
        C9 -->|"yes"| C10 --> C11
        C9 -->|"no"| C11
        C11 --> C12
        C12 -->|"yes"| C13 --> C14
        C12 -->|"no"| C14
    end

    A13 -.->|"stale index avoided via generation"| C2
    B8 -.->|"collapsed months excluded"| C5
```

## 10. DevOps and Integrity Seal

```mermaid
flowchart LR
    classDef dev fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#ffffff
    classDef proxy fill:#155e75,stroke:#22d3ee,stroke-width:2px,color:#ffffff
    classDef backend fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#ffffff
    classDef decision fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#ffffff
    classDef danger fill:#991b1b,stroke:#f87171,stroke-width:2px,color:#ffffff
    classDef success fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#ffffff

    subgraph sg_gas["GAS deploy - npm run gas:push"]
        D1["Edit gas files"]:::dev
        D2["seal_integrity.mjs<br/>SHA-256 over seed + author, institution,<br/>faculty, app name, year"]:::backend
        D3["Write EXPECTED_META_SEAL into About.gs"]:::backend
        D4["clasp push --force<br/>updates HEAD"]:::backend
        D5["clasp deploy -i active deployment ID<br/>external clients get new code"]:::success
        D6["Runtime: verifyAppSignature on every request"]:::backend
        D7{"Seal matches?"}:::decision
        D8["System locked: SYSTEM_INTEGRITY_VIOLATION"]:::danger
        D1 --> D2 --> D3 --> D4 --> D5 --> D6 --> D7
        D7 -->|"no"| D8
    end

    subgraph sg_test["Verification"]
        T1["npm test"]:::dev
        T2["check_gas_syntax"]:::dev
        T3["search bar suites + search scope"]:::dev
        T4["router registry + kpmmonitor dedup"]:::dev
        T5["row filter + fixformat + web base url"]:::dev
        T6["deep_scan.mjs<br/>frontend to backend action parity,<br/>column constant parity"]:::dev
        T1 --> T2 --> T3 --> T4 --> T5
        T5 --> T6
    end

    subgraph sg_git["Git shortcuts"]
        U1{"Command"}:::decision
        U2["up: git add, conventional commit,<br/>push current branch"]:::dev
        U3{"gas files changed?"}:::decision
        U4["gas:push + clasp deploy"]:::backend
        U5["graphify update"]:::dev
        U6["syc: commit, push current,<br/>merge into main, push main"]:::dev
        U7["Merge main into Beta and Apps personel<br/>push each, return to start branch"]:::dev
        U1 -->|"up"| U2 --> U3
        U3 -->|"yes"| U4 --> U5
        U3 -->|"no"| U5
        U1 -->|"syc"| U6 --> U7
    end

    subgraph sg_ci["GitHub Actions"]
        CI1["push or PR to main, Beta, Alpha,<br/>beta0, Apps personel"]:::dev
        CI2["ci.yml: seal check, check:gas, npm test,<br/>web test + build, mobile build, deep scan"]:::dev
        CI3["lint.yml: markdownlint"]:::dev
        CI4["release-apk.yml on tag, mobile changes,<br/>or manual dispatch"]:::dev
        CI5["Vite build, cap sync, gradlew assembleRelease"]:::dev
        CI6["Publish signed APK as GitHub Release"]:::success
        CI1 --> CI2
        CI1 --> CI3
        CI1 --> CI4 --> CI5 --> CI6
    end

    subgraph sg_host["Hosting and build targets"]
        H1{"Web hosting"}:::decision
        H2["docker compose up --build<br/>server.mjs on port 3000"]:::proxy
        H3["deploy-vercel.ps1<br/>currently disabled, see REHOST_WEB"]:::proxy
        H4["Set Script Property WEB_APP_BASE_URL<br/>so printed QR codes stay valid"]:::danger
        H5["Mobile: build-apk.ps1"]:::dev
        H6["npm run build, npx cap sync android, Gradle"]:::dev
        H7["Driver-KPM signed APK"]:::success
        H1 -->|"local"| H2
        H1 -->|"cloud"| H3 --> H4
        H5 --> H6 --> H7
    end

    D4 -.-> T1
    U4 -.-> D2
    CI2 -.-> D2
```
