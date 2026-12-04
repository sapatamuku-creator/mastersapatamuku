/**
 * SAPATAMU.KU - CENTRAL BACKEND (UPDATED 2026)
 * Fokus: Auth, Register, Auto-Copy, Email & WA Recovery
 * Migrated to New Drive Environment
 */

var SUPABASE_URL = PropertiesService.getScriptProperties().getProperty('SUPABASE_URL') || 'https://llrapesaaoliyjrrrsjh.supabase.co';
var SUPABASE_KEY = PropertiesService.getScriptProperties().getProperty('SUPABASE_KEY') || 'sb_publishable_414hQDyPBaFi0fnzmIKyZw_Iwa09Q0u';

// ── CSRF PROTECTION: Signed Timestamp Token ──
var CSRF_SECRET = PropertiesService.getScriptProperties().getProperty('CSRF_SECRET');
if (!CSRF_SECRET) {
  CSRF_SECRET = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('CSRF_SECRET', CSRF_SECRET);
}
var CSRF_MAX_AGE = 300; // 5 minutes

function generateCsrfToken(username) {
  var ts = Math.floor(Date.now() / 1000);
  var data = username + ':' + ts;
  var hmac = Utilities.computeHmacSha256Signature(data, CSRF_SECRET);
  return data + ':' + hmac;
}

function validateCsrfToken(token) {
  if (!token || typeof token !== 'string') return false;
  var parts = token.split(':');
  if (parts.length !== 3) return false;
  var username = parts[0];
  var ts = parseInt(parts[1]);
  var hmac = parts[2];
  // Check expiry
  var now = Math.floor(Date.now() / 1000);
  if (now - ts > CSRF_MAX_AGE) return false;
  // Verify HMAC
  var expectedHmac = Utilities.computeHmacSha256Signature(username + ':' + ts, CSRF_SECRET);
  return hmac === expectedHmac;
}

function requireCsrf(request) {
  var token = request.csrf_token;
  if (!token && request.headers) {
    token = request.headers['x-csrf-token'];
  }
  if (!validateCsrfToken(token)) {
    return createResponse({ status: "error", message: "Sesi tidak valid atau sudah kedaluwarsa. Silakan muat ulang halaman." });
  }
  return null; // valid
}

function supabaseFetch(url, options) {
  options = options || {};
  options.headers = options.headers || {};
  options.headers["User-Agent"] = "SapaTamu-Backend/1.0";
  
  // Ambil secret key dari Script Properties untuk validasi RLS (bypassing Kong browser block)
  try {
    const secretKey = PropertiesService.getScriptProperties().getProperty("SUPABASE_KEY");
    if (secretKey) {
      options.headers["x-sapatamu-secret"] = secretKey;
    }
  } catch (e) {
    console.error("Gagal membaca Script Properties SUPABASE_KEY: " + e.toString());
  }
  
  return UrlFetchApp.fetch(url, options);
}

// Helper: Hash password menggunakan Supabase RPC (bcrypt)
function hashPassword(password) {
  try {
    const url = SUPABASE_URL + '/rest/v1/rpc/hash_password';
    const res = supabaseFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_KEY
      },
      payload: JSON.stringify({ p_password: password })
    });
    const hash = res.getContentText();
    return hash || password; // Fallback ke plaintext jika RPC gagal
  } catch (e) {
    console.error("Gagal hash password: " + e.toString());
    return password; // Fallback ke plaintext
  }
}

// Helper: Verify password menggunakan Supabase RPC
function verifyPasswordRPC(password, hash) {
  try {
    const url = SUPABASE_URL + '/rest/v1/rpc/verify_password';
    const res = supabaseFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_KEY
      },
      payload: JSON.stringify({ p_password: password, p_hash: hash })
    });
    return res.getContentText() === 'true';
  } catch (e) {
    console.error("Gagal verify password: " + e.toString());
    return false;
  }
}

const MASTER_SS_ID = "1R99hDczYr4_OW7l41_DDrYuQRwZx30rhhaRHbJfRq1I"; 
const FOLDER_KLIEN_ID = "1vKXjrfkPLHctEHc_RqK8hSDizpBjph4P"; 
const MASTER_SHEET_NAME = "Sheet1";

// MAPPING TEMPLATE PER KATEGORI
const MASTER_TEMPLATES = {
  "wedding": "10H7oTK0ehhiba9Ire4tUTAV1Hye7RXrNdX6jQJYw20A",
  "birthday": "16qigm_cMOhBf0w5x8FOF26YHraKSfFYSlg574JIa0ew",
  "anniversary": "1e6BMa01k8dTs5uyMWBYaKGY6W7zxziLmVhJ_YfjO8q8",
  "corporate": "1g25_lGhscLxelq5Wa1Sft_QDGu0LOxbd3pNAtmWzt5I",
  "gathering": "1Q-QTWqSx5G2VbQfLoqneMPUIK4f29zz0uaPyAaMREsY"
};
const ADMIN_WA = "6285111567829";
const ADMIN_EMAIL = "sapatamuku@gmail.com";
const FONNTE_TOKEN = "fRx1Canf4GYroBZZNfo7";

// CONFIG MIDTRANS PAYMENT GATEWAY
var MIDTRANS_SERVER_KEY = (function() {
  const hardcoded = "PASTE_KEY_SANDBOX_DISINI";
  if (hardcoded && hardcoded !== "PASTE_KEY_SANDBOX_DISINI" && hardcoded !== "PASTE_KEY_LIVE_DISINI") {
    return hardcoded;
  }
  try {
    const propKey = PropertiesService.getScriptProperties().getProperty("MIDTRANS_SERVER_KEY");
    if (propKey) return propKey;
  } catch (e) {
    console.error("Gagal membaca Script Properties MIDTRANS_SERVER_KEY: " + e.toString());
  }
  return hardcoded;
})();
const MIDTRANS_IS_PRODUCTION = true; // Set ke true jika live production

function handleCentralPost(request) {
  const action = request.action;
  
  // ── CSRF PROTECTION: Validate token on sensitive actions ──
  const csrfActions = ['register', 'changePassword', 'upgradePackage', 'deleteOwnerClient', 'resetPasswordWithToken'];
  if (csrfActions.includes(action)) {
    const csrfErr = requireCsrf(request);
    if (csrfErr) return csrfErr;
  }

  switch(action) {
    case 'copyMaster': return handleCopyMaster(request); 
    case 'register': return handleRegister(request); 
    case 'login': return handleLogin(request);
    case 'verifyAdminPassword': return handleVerifyAdminPassword(request);
    case 'verifyOwnerPass': return handleVerifyOwnerPass(request);
    case 'forgotPassword': return handleForgotPassword(request); 
    case 'resetPasswordWithToken': return handleResetPasswordWithToken(request);
    case 'changePassword': return handleChangePassword(request);
    case 'updateClientData': return handleUpdateClientData(request);  
    case 'saveInvitationConfig': return handleSaveInvitationConfig(request);
    case 'resolveSubdomain': return handleResolveSubdomain(request);
    case 'checkSubdomain': return handleCheckSubdomain(request);
    case 'uploadFile': return handleUploadFile(request);
    case 'createMidtransTransaction': return handleCreateMidtransTransaction(request);
    case 'sendOTP': return handleSendOTP(request);
    case 'verifyOTP': return (function() {
      var r = verifyOTP(request.target || request.whatsapp || request.email, request.otp);
      return createResponse({ status: r.valid ? "success" : "error", message: r.message });
    })();
    case 'savePendingClient': return handleSavePendingClient(request);
    case 'registerAndActivate': return handleRegisterAndActivate(request);
    case 'getOwnerClients': return handleGetOwnerClients(request);
    case 'updateOwnerClient': return handleUpdateOwnerClient(request);
    case 'deleteOwnerClient': return handleDeleteOwnerClient(request);
    case 'sendOwnerOtp': return handleSendOwnerOtp(request);
    case 'verifyOwnerOtp': return handleVerifyOwnerOtp(request);
    case 'syncFromSupabase': return handleSyncFromSupabase(request);
    case 'upgradePackage': return handleUpgradePackage(request);
    case 'syncAllClients': return createResponse({ status: "success", message: syncAllClientsToSupabase() });
    case 'syncAllInvitationConfigs': return createResponse({ status: "success", message: syncAllInvitationConfigsToSupabase() });
    case 'runWishesWatcher': return createResponse({ status: "success", message: watchAndScrapeThirdPartyWishes() });
    case 'setupWishesWatcher': return createResponse({ status: "success", message: setupWishesWatcherTrigger() });
    case 'syncAllMetadataClients': return createResponse({ status: "success", message: syncAllMetadataClients() });
    case 'checkSlot': return handleCheckSlot(request);
    case 'getClientProfile': return handleGetClientProfile(request);
    case 'sendCustomEmail': return handleSendCustomEmail(request);
    case 'cleanDemoData': return createResponse({ status: "success", message: cleanDemoData30Days() });
    default: return createResponse({ status: "error", message: "Action tidak dikenali" });
  }
}

// --- FUNGSI REGISTER (TAMBAH EMAIL) ---
// --- FUNGSI REGISTER (UPDATED FOR SUBDOMAIN) ---
function handleRegister(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    
    const sub = data.subdomain.toLowerCase().replace(/[^a-z0-9]/g, '');

    // Cek duplikasi di Kolom A (Username) atau Kolom J (Subdomain)
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] == sub || values[i][9] == sub) {
        return createResponse({ status: "error", message: "Subdomain / Username sudah terdaftar" });
      }
    }

    const file = DriveApp.getFileById(data.ssId);
    // Gunakan finalFileName dari frontend jika ada (format: "Minggu, 14 Juni 2026 - Alisha & Juan")
    // Fallback ke format lama untuk kompatibilitas
    const finalName = data.finalFileName || ((data.weddingDate || "NoDate") + " - " + data.clientName);
    file.setName(finalName);

    // Append Row ke Master
    // A: Username (Slug), B: ID, C: Pass, D: WA, E: Date, F: Created, G: Email, H: Status, I: Kategori, J: Subdomain (Slug), K: Nama Klien, L: Paket
    const hashedPassword = hashPassword(data.password);
    sheet.appendRow([
      sub,               // A: Username (Slug)
      data.ssId,         // B
      hashedPassword,    // C (hashed)
      data.whatsapp,     // D
      data.weddingDate,  // E
      new Date(),        // F
      data.email,        // G
      "Active",          // H
      data.category || "wedding", // I
      sub,               // J: Subdomain (Slug)
      data.clientName,   // K: Nama Klien (Full)
      data.package || "Silver" // L: Paket Terpilih
    ]);

    // Sinkronisasi ke Supabase
    try {
      syncClientToSupabase({
        username: sub,
        ssid: data.ssId,
        password: hashedPassword, // Password hashed
        whatsapp: data.whatsapp,
        wedding_date: data.weddingDate,
        created_at: new Date().toISOString(),
        email: data.email,
        status: "Active",
        category: data.category || "wedding",
        subdomain: sub,
        client_name: data.clientName,
        package: data.package || ""   // ✅ FIX: kirim field package ke Supabase
      });
      syncAdminPasswordToSupabase();
    } catch (e) {
      console.error("Gagal sync saat pendaftaran ke Supabase: " + e.toString());
    }

    return createResponse({ status: "success", message: "Pendaftaran berhasil" });
  } catch (err) {
    // 🔴 LOG ke system_logs — akan memicu alert WA admin via Gemini
    logToSupabase('REGISTER_CLIENT', 'FAILED', 'GAS', 'Gagal pendaftaran klien baru: ' + err.toString(), { stack: err.stack || '' });
    return createResponse({ status: "error", message: "Gagal pendaftaran: " + err.toString() });
  }
}

// --- SIMPAN DATA PENDING KE SUPABASE (Sebelum Aktivasi Spreadsheet) ---
function handleSavePendingClient(data) {
  try {
    const sub = (data.subdomain || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!sub) return createResponse({ status: "error", message: "Subdomain tidak valid" });

    // Cek duplikasi di Master Sheet
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      const rowSub = String(values[i][9] || values[i][0]).toLowerCase();
      if (rowSub === sub) return createResponse({ status: "error", message: "Subdomain sudah terdaftar" });
    }

    // Simpan ke Supabase dengan status PendingActivation, ssid kosong
    const hashedPassword = hashPassword(data.password);
    syncClientToSupabaseWithResult({
      username: sub, ssid: "",
      password: hashedPassword, whatsapp: data.whatsapp,
      wedding_date: data.weddingDate || "",
      created_at: new Date().toISOString(),
      email: data.email, status: "PendingActivation",
      category: data.category || "wedding",
      subdomain: sub, client_name: data.clientName,
      package: data.package || ""
    });

    return createResponse({ status: "success", message: "Data pendaftaran tersimpan" });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal simpan pending: " + err.toString() });
  }
}

// --- AKTIVASI AKUN: BUAT SPREADSHEET + REGISTER + SYNC SUPABASE ---
function handleRegisterAndActivate(data) {
  try {
    const sub = (data.subdomain || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();

    // Cek duplikasi di Master Sheet (status Active)
    for (let i = 1; i < values.length; i++) {
      const rowSub = String(values[i][9] || values[i][0]).toLowerCase();
      const rowStatus = String(values[i][7]).toLowerCase();
      if (rowSub === sub && rowStatus === 'active') {
        return createResponse({ status: "error", message: "Akun sudah aktif, tidak bisa aktivasi ulang" });
      }
    }

    // Buat Spreadsheet dari Template
    const cat = data.category || 'wedding';
    const templateId = MASTER_TEMPLATES[cat] || MASTER_TEMPLATES['wedding'];
    const templateFile = DriveApp.getFileById(templateId);
    const folder = DriveApp.getFolderById(FOLDER_KLIEN_ID);
    const tgl = data.weddingDate || 'NoDate';
    const clientName = data.clientName || sub;
    const finalFileName = (tgl !== 'NoDate') ? `${tgl} - ${clientName}` : clientName;

    const newFile = templateFile.makeCopy(finalFileName, folder);
    const newSsId = newFile.getId();
    const sheet1 = SpreadsheetApp.openById(newSsId).getSheets()[0];

    // Inject data ke Spreadsheet Klien
    sheet1.getRange("A1:B1").setValues([["Nama Pengantin :", clientName]]);
    sheet1.getRange("A2:B2").setValues([["Hari & Tanggal :", tgl]]);
    sheet1.getRange("A3:B3").setValues([["Lokasi Acara :", data.address || ""]]);
    sheet1.getRange("A4:B4").setValues([["Waktu Acara :", ""]]);
    sheet1.getRange("A5:B5").setValues([["Link Invitation :", ""]]);

    // Append ke Master Sheet (Kolom A–M)
    const hashedPassword = hashPassword(data.password);
    sheet.appendRow([
      sub, newSsId, hashedPassword, data.whatsapp, tgl, new Date(),
      data.email, "Active", cat, sub, clientName,
      data.package || "", tgl  // L: Paket, M: Event Date (slot check)
    ]);

    // Update/Sync ke Supabase dengan status Active + SSID (OPSI A: retry inline, status jujur)
    var sbRes = { code: 0, ok: false, raw: "not-attempted" };
    try {
      sbRes = syncClientToSupabaseWithRetry({
        username: sub, ssid: newSsId,
        password: hashedPassword, whatsapp: data.whatsapp,
        wedding_date: tgl, created_at: new Date().toISOString(),
        email: data.email, status: "Active",
        category: cat, subdomain: sub,
        client_name: clientName, package: data.package || ""
      });
      if (!sbRes.ok) console.error("Sync Supabase aktivasi gagal [" + sub + "]: " + sbRes.raw);
      try { syncAdminPasswordToSupabase(); } catch (adminErr) {
        console.error("Sync admin password gagal: " + adminErr.toString());
      }
    } catch (e) {
      sbRes = { code: 0, ok: false, raw: String(e).substring(0, 300) };
      console.error("Sync Supabase aktivasi gagal: " + e.toString());
    }

    // Kirim Email Invoice/Aktivasi
    if (data.email) {
      const emailHtml = `
      <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 30px; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #E07B7B; margin: 0; font-size: 28px; font-weight: 800;">SapaTamu.ku</h2>
          <p style="color: #8C7560; font-size: 14px; margin-top: 5px;">Aktivasi Akun Berhasil</p>
        </div>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Halo <b>${clientName}</b>,</p>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Terima kasih atas kepercayaan Anda. Pembayaran Anda telah kami terima dan akun SapaTamu Anda kini <b>aktif</b>.</p>
        
        <div style="background-color: #FFF9F6; border: 1px solid #F0E6DE; padding: 20px; border-radius: 8px; margin: 25px 0;">
          <h3 style="margin-top:0; color: #E07B7B; font-size: 16px;">Ringkasan Pesanan:</h3>
          <ul style="color: #4A3F35; font-size: 14px; padding-left: 20px; line-height: 1.8;">
            <li><b>Username/Subdomain:</b> ${sub}</li>
            <li><b>Paket Layanan:</b> ${data.package || "Custom"}</li>
            <li><b>Tanggal Acara:</b> ${tgl}</li>
          </ul>
        </div>
        
        <div style="text-align: center; margin: 35px 0;">
          <a href="https://sapatamuku-creator.github.io/mastersapatamuku/login.html" style="background-color: #E07B7B; color: #ffffff; padding: 14px 28px; text-decoration: none; font-size: 16px; font-weight: bold; border-radius: 8px; display: inline-block;">Masuk ke Dashboard Anda</a>
        </div>
        
        <hr style="border: none; border-top: 1px solid #F0E6DE; margin: 30px 0;">
        <p style="color: #9ca3af; font-size: 12px; text-align: center;">Jika Anda membutuhkan bantuan, silakan hubungi tim Admin kami.</p>
      </div>`;

      try {
        GmailApp.sendEmail(
          data.email, 
          "SapaTamu.ku - Akun Berhasil Diaktifkan!", 
          `Akun Anda dengan username ${sub} telah aktif. Silakan login ke dashboard.`,
          { name: "SapaTamu Activation", htmlBody: emailHtml }
        );
      } catch (e) {
        console.error("Gagal kirim email aktivasi: " + e.toString());
      }
    }

    return createResponse({
      status: "success",
      message: sbRes.ok ? "Akun berhasil diaktifkan!" : "Sheet & Spreadsheet OK, Supabase pending (" + sbRes.code + ") — ditangkap safety sync berikutnya.",
      data: { ssId: newSsId, fileName: finalFileName, sbCode: sbRes.code, sbOk: sbRes.ok, sbRaw: sbRes.raw }
    });
  } catch (err) {
    // 🔴 LOG ke system_logs — error aktivasi akun adalah kejadian kritis
    logToSupabase('ACTIVATE_CLIENT', 'FAILED', 'GAS', 'Gagal aktivasi akun ' + (data.subdomain || '?') + ': ' + err.toString(), { stack: err.stack || '', subdomain: data.subdomain });
    return createResponse({ status: "error", message: "Gagal aktivasi: " + err.toString() });
  }
}

// --- CEK KETERSEDIAAN SLOT (Aman: Data klien lain tidak bocor ke browser) ---
function handleCheckSlot(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    
    const targetDate = String(data.date || '').trim();
    if (!targetDate) return createResponse({ status: "error", message: "Tanggal tidak diberikan" });
    
    const excludeUser = String(data.excludeUsername || '').toLowerCase();
    const usherOnly = data.usherOnly === true;

    let bookedCount = 0;
    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const rowDate = String(row[4] || '').trim();
      const rowUser = String(row[0] || '').toLowerCase();
      const rowPackage = String(row[11] || '').toLowerCase();
      const rowStatus = String(row[7] || '').toLowerCase();
      
      if (rowStatus !== 'active') continue;
      if (rowDate !== targetDate) continue;
      if (excludeUser && rowUser === excludeUser) continue;
      
      if (usherOnly) {
        // Hanya hitung yang paket guestbook/collaboration karena butuh tim usher
        if (rowPackage.includes('guestbook') || rowPackage.includes('collaboration')) {
          bookedCount++;
        }
      } else {
        bookedCount++;
      }
    }

    return createResponse({ status: "success", available: bookedCount === 0 });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal cek slot: " + err.toString() });
  }
}

// --- AMBIL PROFIL KLIEN (Aman: Tidak mengirim password ke browser) ---
function handleGetClientProfile(data) {
  try {
    const username = String(data.username || '').toLowerCase().trim();
    if (!username) return createResponse({ status: "error", message: "Username tidak diberikan" });
    
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();

    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const rowUser = String(row[0] || '').toLowerCase();
      const rowSub  = String(row[9] || '').toLowerCase();
      if (rowUser === username || rowSub === username) {
        // Kembalikan data profil TANPA password
        return createResponse({
          status: "success",
          data: {
            username:     row[0],
            ssid:         row[1],
            whatsapp:     row[3],
            wedding_date: String(row[4] || ''),
            email:        row[6],
            status:       row[7],
            category:     row[8],
            subdomain:    row[9],
            client_name:  row[10],
            package:      row[11] || ''
          }
        });
      }
    }
    return createResponse({ status: "error", message: "Client tidak ditemukan" });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal ambil profil: " + err.toString() });
  }
}

function handleGetOwnerClients(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    if (data.adminPassword !== adminPass) {
      return createResponse({ status: "error", message: "Password admin tidak valid" });
    }
    const values = sheet.getDataRange().getValues();
    const dValues = sheet.getDataRange().getDisplayValues();
    const clients = [];
    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const dRow = dValues[i];
      if (!row[0]) continue;
      
      let pwd = row[2];
      if (pwd instanceof Date) {
        pwd = dRow[2].replace(/\s+/g, '').toLowerCase();
      } else {
        pwd = String(pwd || "");
      }
      
      clients.push({
        username: row[0], ssid: row[1], password: pwd,
        whatsapp: row[3], wedding_date: String(row[4] || ""),
        created_at: String(row[5] || ""), email: row[6],
        status: row[7], category: row[8], subdomain: row[9],
        client_name: row[10], package: row[11] || "", event_date_m: row[12] || ""
      });
    }
    return createResponse({ status: "success", data: clients });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal ambil data: " + err.toString() });
  }
}

// --- OWNER DASHBOARD: UPDATE CLIENT (SYNC KE SUPABASE + MASTER SHEET) ---
function handleUpdateOwnerClient(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    if (data.adminPassword !== adminPass) {
      return createResponse({ status: "error", message: "Password admin tidak valid" });
    }
    const values = sheet.getDataRange().getValues();
    const dValues = sheet.getDataRange().getDisplayValues();
    let rowIndex = -1;
    const targetSub = String(data.originalUsername || "").toLowerCase();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]).toLowerCase() === targetSub) { rowIndex = i + 1; break; }
    }
    if (rowIndex === -1) return createResponse({ status: "error", message: "Client tidak ditemukan" });

    const c = data.clientData;
    const orig = values[rowIndex - 1];
    const dOrig = dValues[rowIndex - 1];
    
    let origPwd = orig[2];
    if (origPwd instanceof Date) {
      origPwd = dOrig[2].replace(/\s+/g, '').toLowerCase();
    } else {
      origPwd = String(origPwd || "");
    }

    const newRow = [
      c.username || orig[0], c.ssid || orig[1], c.password || origPwd,
      c.whatsapp || orig[3], c.wedding_date || orig[4], orig[5],
      c.email || orig[6], c.status || orig[7], c.category || orig[8],
      c.subdomain || orig[9], c.client_name || orig[10],
      c.package !== undefined ? c.package : (orig[11] || ""),
      c.event_date_m !== undefined ? c.event_date_m : (orig[12] || "")
    ];
    sheet.getRange(rowIndex, 1, 1, 13).setValues([newRow]);

    // Sync perubahan ke Supabase (OPSI A: retry inline, status jujur; idempotent aman di-retry frontend)
    var sbUpd = { code: 0, ok: false, raw: "not-attempted" };
    try {
      sbUpd = syncClientToSupabaseWithRetry({
        username: newRow[0], ssid: newRow[1], password: newRow[2],
        whatsapp: newRow[3], wedding_date: newRow[4],
        created_at: new Date(newRow[5]).toISOString(),
        email: newRow[6], status: newRow[7], category: newRow[8],
        subdomain: newRow[9], client_name: newRow[10], package: newRow[11] || ""
      });
      if (!sbUpd.ok) console.error("Sync update owner ke Supabase gagal: " + sbUpd.raw);
    } catch (e) {
      sbUpd = { code: 0, ok: false, raw: String(e).substring(0, 300) };
      console.error("Sync update owner ke Supabase gagal: " + e.toString());
    }

    return createResponse({
      status: "success",
      message: sbUpd.ok ? "Data client berhasil diperbarui." : "Spreadsheet OK, Supabase pending (" + sbUpd.code + ") — ulangi Simpan atau tunggu safety sync.",
      sbCode: sbUpd.code, sbOk: sbUpd.ok, sbRaw: sbUpd.raw
    });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal update data: " + err.toString() });
  }
}

// --- OWNER DASHBOARD: DELETE CLIENT (HAPUS MASTER ROW, SPREADSHEET FILES, SUPABASE ROW) ---
function handleDeleteOwnerClient(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    if (data.adminPassword !== adminPass) {
      return createResponse({ status: "error", message: "Password admin tidak valid" });
    }

    const values = sheet.getDataRange().getValues();
    let rowIndex = -1;
    let ssidToDelete = "";
    
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] === data.username) {
        if (String(values[i][7]) === 'Active') {
           return createResponse({ status: "error", message: "Client berstatus Active tidak boleh dihapus! Ubah ke Inactive terlebih dahulu."});
        }
        rowIndex = i + 1; // 1-indexed for Sheets
        ssidToDelete = values[i][1];
        break;
      }
    }

    if (rowIndex === -1) {
      return createResponse({ status: "error", message: "Data client tidak ditemukan." });
    }

    // 1. Hapus dari Master Sheet
    sheet.deleteRow(rowIndex);

    // 2. Hapus Spreadsheet File (pindahkan ke sampah)
    if (ssidToDelete) {
      try {
        DriveApp.getFileById(ssidToDelete).setTrashed(true);
      } catch (errDrive) {
        console.error("Gagal hapus file drive: " + errDrive.toString());
      }
    }

    // 3. Hapus dari Supabase via REST API
    try {
      deleteClientFromSupabaseWithResult(data.username);
    } catch(errSb) {
       console.error("Gagal hapus dari supabase: " + errSb.toString());
    }

    return createResponse({ status: "success", message: "Data client dan spreadsheet berhasil dihapus." });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal hapus client: " + err.toString() });
  }
}

// --- OWNER 2FA OTP GENERATION & VERIFICATION ---
function handleSendOwnerOtp(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    if (data.adminPassword !== adminPass) {
      return createResponse({ status: "error", message: "Password admin tidak valid" });
    }

    const method = data.method || "email";
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const now = Math.floor(Date.now() / 1000);
    const expiry = now + 300; // 5 menit

    // Simpan OTP ke ScriptProperties
    const props = PropertiesService.getScriptProperties();
    props.setProperty('owner_otp_code', otp);
    props.setProperty('owner_otp_expiry', String(expiry));

    if (method === "email") {
      const emailTarget = "opick8c@gmail.com";
      const subject = "🔐 Kode Verifikasi 2FA Owner SapaTamu.ku - " + otp;
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; padding: 20px; background-color: #0F0F14; color: #E8E8F0; border-radius: 12px;">
          <h2 style="color: #C8962E; margin-bottom: 10px;">Verifikasi 2-Langkah Owner Access</h2>
          <p>Anda sedang mencoba masuk ke Owner Dashboard SapaTamu.ku.</p>
          <p>Berikut adalah kode OTP Anda (berlaku 5 menit):</p>
          <div style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #E07B7B; margin: 20px 0; padding: 15px; background: #1A1A24; border-radius: 8px; text-align: center; border: 1px solid #2E2E42;">
            ${otp}
          </div>
          <p style="font-size: 12px; color: #888899;">Jika Anda tidak melakukan permintaan ini, segera amankan akun Anda.</p>
        </div>
      `;
      MailApp.sendEmail({
        to: emailTarget,
        subject: subject,
        htmlBody: htmlBody
      });
      return createResponse({ status: "success", message: "OTP dikirim ke Email opick8c@gmail.com" });
    } else {
      const waTarget = "6282214578132";
      const waMessage = `🔐 *Kode Verifikasi 2FA Owner SapaTamu.ku*\n\nKode OTP Anda adalah: *${otp}*\n\nKode ini berlaku selama 5 menit. Jangan berikan kode ini kepada siapapun.`;
      
      // Kirim via Fonnte WA Gateway
      const options = {
        method: "post",
        headers: { "Authorization": FONNTE_TOKEN },
        payload: { target: waTarget, message: waMessage }
      };
      UrlFetchApp.fetch("https://api.fonnte.com/send", options);
      return createResponse({ status: "success", message: "OTP dikirim ke WA 6282214578132" });
    }
  } catch (e) {
    return createResponse({ status: "error", message: "Gagal mengirim OTP: " + e.toString() });
  }
}

function handleVerifyOwnerOtp(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    if (data.adminPassword !== adminPass) {
      return createResponse({ status: "error", message: "Password admin tidak valid" });
    }

    const props = PropertiesService.getScriptProperties();
    const storedOtp = props.getProperty('owner_otp_code');
    const storedExpiry = parseInt(props.getProperty('owner_otp_expiry') || "0");
    const now = Math.floor(Date.now() / 1000);

    if (!storedOtp || now > storedExpiry) {
      return createResponse({ status: "error", message: "Kode OTP sudah kadaluarsa. Silakan minta kode baru." });
    }

    if (String(data.otp).trim() === String(storedOtp).trim()) {
      // Hapus OTP setelah sukses diverifikasi (one-time use)
      props.deleteProperty('owner_otp_code');
      props.deleteProperty('owner_otp_expiry');
      return createResponse({ status: "success", message: "Verifikasi 2FA Berhasil" });
    } else {
      return createResponse({ status: "error", message: "Kode OTP salah. Periksa kembali SMS/WA/Email Anda." });
    }
  } catch(e) {
    return createResponse({ status: "error", message: "Error verifikasi OTP: " + e.toString() });
  }
}

function deleteClientFromSupabaseWithResult(username) {
  const sbUrl = SUPABASE_URL + "/rest/v1/clients?username=eq." + encodeURIComponent(username);
  
  const options = {
    method: "delete",
    headers: {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY
    },
    muteHttpExceptions: true
  };
  
  const response = supabaseFetch(sbUrl, options);
  return response.getContentText();
}


function handleSendOTP(data) {
  try {
    const channel = data.channel || "wa";
    const target = channel === "email" ? data.email : data.whatsapp;
    
    if (!target) {
      return createResponse({ status: "error", message: channel === "email" ? "Email tujuan wajib diisi" : "WhatsApp tujuan wajib diisi" });
    }

    // ── SERVER-SIDE OTP GENERATION ──
    const otp = String(Math.floor(100000 + Math.random() * 900000));
    const props = PropertiesService.getScriptProperties();
    const otpKey = 'otp_' + target.replace(/[^a-zA-Z0-9]/g, '_');
    const otpExpiryKey = otpKey + '_expiry';
    props.setProperty(otpKey, otp);
    props.setProperty(otpExpiryKey, String(Date.now() + 5 * 60 * 1000)); // 5 minutes expiry

    if (channel === "email") {
      const emailHtml = `
      <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 30px; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #E07B7B; margin: 0; font-size: 28px; font-weight: 800;">SapaTamu.ku</h2>
          <p style="color: #8C7560; font-size: 14px; margin-top: 5px;">Verifikasi Keamanan Akun</p>
        </div>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Halo,</p>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Berikut adalah kode OTP 6-digit untuk melanjutkan proses pendaftaran atau verifikasi akun SapaTamu Anda:</p>
        <div style="background-color: #FFF9F6; border: 2px dashed #E07B7B; padding: 20px; text-align: center; border-radius: 8px; margin: 25px 0;">
          <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #4A3F35;">${otp}</span>
        </div>
        <p style="color: #4A3F35; font-size: 14px; line-height: 1.5;"><strong>Peringatan Keamanan:</strong> Jangan pernah membagikan kode OTP ini kepada siapa pun, termasuk pihak yang mengaku sebagai tim SapaTamu.ku.</p>
        <hr style="border: none; border-top: 1px solid #F0E6DE; margin: 30px 0;">
        <p style="color: #9ca3af; font-size: 12px; text-align: center;">Email ini dihasilkan secara otomatis. Mohon tidak membalas email ini.</p>
      </div>`;

      MailApp.sendEmail({
        to: data.email,
        subject: "Kode Verifikasi OTP SapaTamu.ku",
        htmlBody: emailHtml,
        name: "SapaTamu Security"
      });
      return createResponse({ status: "success", message: "OTP terkirim via Email" });
    } else {
      // Default to WA
      const message = `*KODE OTP SAPATAMU.KU*\n\nKode OTP Anda adalah: *${otp}*\n\nKode ini digunakan untuk verifikasi pendaftaran akun SapaTamu Anda. Rahasiakan kode ini dari siapa pun.`;
      const res = sendWA(data.whatsapp, message);
      if (res === "success") {
        return createResponse({ status: "success", message: "OTP terkirim via WhatsApp" });
      } else {
        props.deleteProperty(otpKey);
        props.deleteProperty(otpExpiryKey);
        return createResponse({ status: "error", message: "Gagal mengirim OTP: " + res });
      }
    }
  } catch (e) {
    return createResponse({ status: "error", message: "Terjadi error OTP: " + e.toString() });
  }
}

// ── CUSTOM EMAIL SENDER (Menggunakan MailApp dari akun sapatamuku@gmail.com) ──
function handleSendCustomEmail(data) {
  try {
    const recipient = data.recipient || data.email;
    const subject = data.subject || "Notifikasi SapaTamu.id";
    const htmlBody = data.htmlBody || data.message || "Pemberitahuan dari SapaTamu.id";
    const senderName = data.senderName || "SapaTamu Security";

    if (!recipient) {
      return createResponse({ status: "error", message: "Alamat email penerima wajib diisi" });
    }

    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      htmlBody: htmlBody,
      name: senderName
    });

    return createResponse({ status: "success", message: "Email berhasil dikirim ke " + recipient });
  } catch (e) {
    return createResponse({ status: "error", message: "Gagal kirim email: " + e.toString() });
  }
}

// ── SERVER-SIDE OTP VERIFICATION ──
function verifyOTP(target, inputOtp) {
  const props = PropertiesService.getScriptProperties();
  const otpKey = 'otp_' + target.replace(/[^a-zA-Z0-9]/g, '_');
  const otpExpiryKey = otpKey + '_expiry';
  const storedOtp = props.getProperty(otpKey);
  const expiry = props.getProperty(otpExpiryKey);
  
  if (!storedOtp) return { valid: false, message: "OTP tidak ditemukan atau sudah digunakan" };
  if (expiry && Date.now() > parseInt(expiry)) {
    props.deleteProperty(otpKey);
    props.deleteProperty(otpExpiryKey);
    return { valid: false, message: "OTP sudah kedaluwarsa (5 menit)" };
  }
  if (storedOtp !== String(inputOtp)) return { valid: false, message: "OTP salah" };
  
  // OTP valid — delete after use
  props.deleteProperty(otpKey);
  props.deleteProperty(otpExpiryKey);
  return { valid: true };
}

function sendWA(target, message) {
  const url = "https://api.fonnte.com/send";
  
  // Pastikan target hanya berisi angka (hapus simbol +, spasi, dll)
  const cleanTarget = target.toString().replace(/[^0-9]/g, '');
  
  const payload = {
    'target': cleanTarget,
    'message': message,
    'countryCode': '62' // Memastikan format Indonesia
  };

  const options = {
    'method': 'post',
    'headers': {
      'Authorization': FONNTE_TOKEN // Masukkan token device Anda di sini
    },
    'payload': payload,
    'muteHttpExceptions': true // Agar GAS tidak berhenti jika API error
  };

  try {
    const response = UrlFetchApp.fetch(url, options);
    const result = response.getContentText();
    console.log("Fonnte Response: " + result);
    
    const json = JSON.parse(result);
    if (json.status === true) {
      return "success";
    } else {
      // 🔴 LOG kegagalan pengiriman WA ke system_logs
      logToSupabase('SEND_WA', 'FAILED', 'GAS', 'Fonnte menolak pengiriman WA ke ' + cleanTarget + ': ' + (json.reason || 'Tidak ada alasan'), { target: cleanTarget, reason: json.reason });
      return "failed: " + json.reason;
    }
  } catch (e) {
    console.log("Error: " + e.toString());
    // 🔴 LOG error jaringan ke system_logs
    logToSupabase('SEND_WA', 'FAILED', 'GAS', 'Error jaringan saat hubungi Fonnte API: ' + e.toString(), { target: cleanTarget });
    return "error: " + e.toString();
  }
}

// Format Pesan Formal untuk Pemulihan
function handleForgotPassword(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    let userData = null;

    for (let i = 1; i < values.length; i++) {
      if (values[i][0] == data.username && (values[i][3] == data.contact || values[i][6] == data.contact)) {
        userData = {
          name: values[i][0],
          pass: values[i][2],
          wa: values[i][3],
          email: values[i][6]
        };
        break;
      }
    }

    if (!userData) return createResponse({ status: "error", message: "Data akun tidak ditemukan." });

    // Generate Token (6 jam valid)
    const token = Utilities.getUuid();
    CacheService.getScriptCache().put("reset_" + token, userData.name, 21600); 

    // Build reset link. Either use provided origin, or fallback to default pages
    const baseUrl = data.baseUrl || "https://sapatamuku-creator.github.io/mastersapatamuku";
    const resetLink = baseUrl + (baseUrl.endsWith('/') ? '' : '/') + "reset.html?token=" + token;

    const emailHtml = `
      <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 30px; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #E07B7B; margin: 0; font-size: 28px; font-weight: 800;">SapaTamu.ku</h2>
          <p style="color: #8C7560; font-size: 14px; margin-top: 5px;">Permintaan Reset Password</p>
        </div>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Halo <b>${userData.name}</b>,</p>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Kami menerima permintaan untuk melakukan pengaturan ulang kata sandi (reset password) pada akun SapaTamu Anda.</p>
        
        <div style="text-align: center; margin: 35px 0;">
          <a href="${resetLink}" style="background-color: #E07B7B; color: #ffffff; padding: 14px 28px; text-decoration: none; font-size: 16px; font-weight: bold; border-radius: 8px; display: inline-block;">Reset Password Saya</a>
        </div>
        
        <p style="color: #4A3F35; font-size: 14px; line-height: 1.5;">Tautan ini hanya berlaku selama 6 jam. Jika Anda tidak merasa melakukan permintaan ini, abaikan email ini dan akun Anda akan tetap aman.</p>
        
        <hr style="border: none; border-top: 1px solid #F0E6DE; margin: 30px 0;">
        <p style="color: #9ca3af; font-size: 12px; text-align: center;">Email ini dihasilkan secara otomatis. Mohon tidak membalas email ini.</p>
      </div>`;

    if (userData.email) {
      GmailApp.sendEmail(
        userData.email, 
        "Reset Akses SapaTamu.ku", 
        `Gunakan link berikut untuk mereset password Anda: ${resetLink}`,
        {
          name: "SapaTamu Security",
          htmlBody: emailHtml
        }
      );
    }
    
    // Kirim WA Otomatis
    const formalMsg = `Yth. Bapak/Ibu *${userData.name}*,\n\nKami menerima permintaan pengaturan ulang kata sandi akun SapaTamu Anda. Silakan klik tautan berikut untuk mengganti sandi:\n${resetLink}\n\n(Tautan berlaku selama 6 jam)\n\nJika Anda tidak merasa meminta reset password, abaikan pesan ini.`;
    sendWA(userData.wa, formalMsg);

    return createResponse({ status: "success", message: "Tautan reset telah dikirimkan secara otomatis via WhatsApp & Email." });
  } catch (err) {
    return createResponse({ status: "error", message: "Terjadi gangguan sistem. Silakan hubungi Admin." });
  }
}

function handleResetPasswordWithToken(data) {
  try {
    const token = data.token;
    const newPass = data.newPass;

    if (!token || !newPass) return createResponse({ status: "error", message: "Token dan password baru wajib diisi." });

    const username = CacheService.getScriptCache().get("reset_" + token);
    if (!username) return createResponse({ status: "error", message: "Token tidak valid atau sudah kadaluarsa. Silakan minta ulang reset password dari awal." });

    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();

    let updated = false;
    for (let i = 1; i < values.length; i++) {
      if (values[i][0] == username) {
        sheet.getRange(i + 1, 3).setValue(newPass); // Update Kolom C
        updated = true;
        break;
      }
    }

    if (!updated) return createResponse({ status: "error", message: "Akun tidak ditemukan pada sistem." });

    // Hapus token agar tidak bisa digunakan lagi
    CacheService.getScriptCache().remove("reset_" + token);

    // Minta force sync ke Supabase
    manualForceSyncAllClients();

    return createResponse({ status: "success", message: "Password berhasil diubah." });
  } catch (err) {
    return createResponse({ status: "error", message: "Terjadi kesalahan sistem: " + err.toString() });
  }
}

// --- FUNGSI GANTI PASSWORD ---
function handleChangePassword(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();

    for (let i = 1; i < values.length; i++) {
      const storedPass = String(values[i][2] || '');
      let passwordMatch = false;

      // Cek password: plaintext atau bcrypt hash
      if (storedPass === data.currentPass) {
        passwordMatch = true;
      } else if (storedPass.length === 60 && storedPass.startsWith('$2')) {
        passwordMatch = verifyPasswordRPC(data.currentPass, storedPass);
      }

      if (values[i][0] == data.username && passwordMatch) {
        // Hash password baru sebelum simpan
        const hashedPassword = hashPassword(data.newPass);
        sheet.getRange(i + 1, 3).setValue(hashedPassword); // Update Kolom C

        // Sinkronisasi perubahan password ke Supabase
        try {
          syncClientToSupabase({
            username: values[i][0],
            ssid: values[i][1],
            password: hashedPassword, // Password hashed
            whatsapp: values[i][3],
            wedding_date: values[i][4],
            created_at: values[i][5] ? new Date(values[i][5]).toISOString() : new Date().toISOString(),
            email: values[i][6],
            status: values[i][7] || "Active",
            category: values[i][8] || "wedding",
            subdomain: values[i][9] || values[i][0],
            client_name: values[i][10]
          });
        } catch (errSupabase) {
          console.error("Gagal sync password baru ke Supabase: " + errSupabase.toString());
        }

        return createResponse({ status: "success", message: "Password berhasil diperbarui secara permanen." });
      }
    }
    return createResponse({ status: "error", message: "Password saat ini tidak cocok." });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal memperbarui database." });
  }
}

// --- FUNGSI LAINNYA ---
function handleCopyMaster(data) {
  try {
    const category = (data.category || "wedding").toLowerCase();
    const templateId = MASTER_TEMPLATES[category] || MASTER_TEMPLATES["wedding"];
    
    const folder = DriveApp.getFolderById(FOLDER_KLIEN_ID);
    const template = DriveApp.getFileById(templateId);
    const newFile = template.makeCopy("[" + category.toUpperCase() + "] " + data.clientName, folder);
    const newId = newFile.getId();
    const targetSS = SpreadsheetApp.openById(newId);
    const targetSheet = targetSS.getSheetByName(MASTER_SHEET_NAME);
    
    // Simpan Kategori di Sheet Config (B3)
    let configSheet = targetSS.getSheetByName("Config");
    if (!configSheet) {
      configSheet = targetSS.insertSheet("Config");
      configSheet.getRange("A1:A3").setValues([["URL_FOTO"], ["PRESET_STYLE"], ["CATEGORY"]]);
    }
    configSheet.getRange("B3").setValue(category.toUpperCase());

    const themes = {
      wedding: { client: "Nama Pengantin :", date: "Hari & Tanggal :", loc: "Lokasi Acara :", time: "Waktu Acara :", link: "Link Invitation :" },
      birthday: { client: "Nama Klien :", date: "Hari & Tanggal :", loc: "Lokasi Acara :", time: "Waktu Acara :", link: "Link Invitation :" },
      anniversary: { client: "Nama Klien :", date: "Hari & Tanggal :", loc: "Lokasi Acara :", time: "Waktu Acara :", link: "Link Invitation :" },
      corporate: { client: "Nama Perusahaan :", date: "Hari & Tanggal :", loc: "Lokasi Acara :", time: "Waktu Acara :", link: "Link Invitation :" },
      gathering: { client: "Nama Komunitas :", date: "Hari & Tanggal :", loc: "Lokasi Acara :", time: "Waktu Acara :", link: "Link Invitation :" }
    };
    const t = themes[category] || themes.wedding;

    targetSheet.getRange("A1:B1").setValues([[t.client, data.eventData.nama]]);
    targetSheet.getRange("D1:G1").setValues([["Sesi Undangan :", data.eventData.s1, data.eventData.s2, data.eventData.s3]]);
    targetSheet.getRange("A2:B2").setValues([[t.date, data.eventData.tgl]]);
    targetSheet.getRange("A3:B3").setValues([[t.loc, data.eventData.lokasi]]);
    targetSheet.getRange("A4:B4").setValues([[t.time, data.eventData.waktu]]);
    targetSheet.getRange("A5:B5").setValues([[t.link, data.eventData.link]]);

    return createResponse({ status: "success", message: "Spreadsheet berhasil dibuat", data: { fileId: newId } });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal Copy: " + err.toString() });
  }
}

function handleLogin(data) {
  try {
    const normalize = s => String(s || "").toLowerCase().replace(/[\s&]/g, '');
    const targetUser = normalize(data.username);
    const inputPass  = String(data.password || "");

    // ── RATE LIMITING: 5 attempts per 15 minutes per username ──
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_SECONDS = 900; // 15 minutes
    const props = PropertiesService.getScriptProperties();
    const rateKey = 'login_attempts_' + targetUser;
    const lockKey = 'login_lockout_' + targetUser;
    
    // Check if account is locked
    const lockTime = props.getProperty(lockKey);
    if (lockTime) {
      const elapsed = (Date.now() - parseInt(lockTime)) / 1000;
      if (elapsed < LOCKOUT_SECONDS) {
        const remaining = Math.ceil(LOCKOUT_SECONDS - elapsed);
        return createResponse({ status: "error", message: "Terlalu banyak percobaan gagal. Coba lagi dalam " + remaining + " detik." });
      }
      // Lockout expired, clear it
      props.deleteProperty(lockKey);
      props.deleteProperty(rateKey);
    }

    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    const dValues = sheet.getDataRange().getDisplayValues();

    // Baca admin password dari K1 (kolom 11, index 10) — baris pertama header
    const adminPassword = String(sheet.getRange(1, 11).getValue() || "").trim();

    for (let i = 1; i < values.length; i++) {
      const colA = normalize(values[i][0]);  // Col A: username asli
      const colJ = normalize(values[i][9]);  // Col J: subdomain slug

      if (colA !== targetUser && colJ !== targetUser) continue;

      // Cocok username — tentukan role berdasarkan password
      let clientPassword = values[i][2];
      if (clientPassword instanceof Date) {
        clientPassword = dValues[i][2].replace(/\s+/g, '').toLowerCase();
      } else {
        clientPassword = String(clientPassword || "");
      }
      
      let role = null;

      // Cek admin password: plaintext atau bcrypt hash
      if (adminPassword) {
        if (inputPass === adminPassword) {
          role = "usher";
        } else if (adminPassword.length === 60 && adminPassword.startsWith('$2')) {
          if (verifyPasswordRPC(inputPass, adminPassword)) {
            role = "usher";
          }
        }
      }

      // Cek client password: plaintext atau bcrypt hash
      if (!role) {
        if (inputPass === clientPassword) {
          role = "client";
        } else if (clientPassword.length === 60 && clientPassword.startsWith('$2')) {
          if (verifyPasswordRPC(inputPass, clientPassword)) {
            role = "client";
          }
        }
      }

      if (!role) {
        // Increment failed attempt counter
        const attempts = parseInt(props.getProperty(rateKey) || '0') + 1;
        props.setProperty(rateKey, String(attempts));
        if (attempts >= MAX_ATTEMPTS) {
          props.setProperty(lockKey, String(Date.now()));
          props.deleteProperty(rateKey);
          return createResponse({ status: "error", message: "Terlalu banyak percobaan gagal. Akun dikunci selama 15 menit." });
        }
        return createResponse({ status: "error", message: "Password salah. Percobaan tersisa: " + (MAX_ATTEMPTS - attempts) });
      }

      // Login successful — reset rate limit
      props.deleteProperty(rateKey);
      props.deleteProperty(lockKey);

      // HANYA SET STATUS KE ACTIVE JIKA BELUM ACTIVE (MENGURANGI LOCK SHEET)
      if (values[i][7] !== "Active") {
        sheet.getRange(i + 1, 8).setValue("Active");
      }

      return createResponse({ status: "success", message: "Login Berhasil", data: {
        username:  values[i][10] || values[i][0], // Kolom K (display name) atau A
        subdomain: values[i][9]  || values[i][0], // Kolom J atau A
        ssId:      values[i][1],
        whatsapp:  values[i][3],
        email:     values[i][6],
        category:  values[i][8] || "wedding",
        role:      role           // ← BARU: 'client' | 'usher'
      } });
    }

    return createResponse({ status: "error", message: "Username atau Password salah" });
  } catch (err) {
    return createResponse({ status: "error", message: "Kesalahan Login: " + err.toString() });
  }
}

// Verifikasi admin password saja (untuk Switch to Admin modal di halaman lapangan)
function handleVerifyAdminPassword(data) {
  try {
    const ss    = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPassword = String(sheet.getRange(1, 11).getValue() || "").trim();
    const inputPass = String(data.password || "");
    if (adminPassword && inputPass === adminPassword) {
      return createResponse({ status: "success", message: "Password admin benar" });
    }
    return createResponse({ status: "error", message: "Password salah" });
  } catch (err) {
    return createResponse({ status: "error", message: err.toString() });
  }
}

// Owner/Super Admin pass verification untuk sortir-admin & owner.html.
// Baca langsung dari Master Sheet (cell K1) & bandingkan secara ketat.
// TIDAK pernah mengembalikan success tanpa kecocokan pass yang valid.
function handleVerifyOwnerPass(data) {
  try {
    const ss    = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const storedPass = String(sheet.getRange(1, 11).getValue() || "").trim();
    const inputPass = String(data.pass || "");
    if (storedPass) {
      // Plaintext ATAU bcrypt hash (sama seperti alur login usher di doPost)
      if (inputPass === storedPass) {
        return createResponse({ status: "success", message: "Password owner benar" });
      }
      if (storedPass.length === 60 && storedPass.startsWith('$2')) {
        if (verifyPasswordRPC(inputPass, storedPass)) {
          return createResponse({ status: "success", message: "Password owner benar" });
        }
      }
    }
    return createResponse({ status: "error", message: "Unauthorized: Incorrect password" });
  } catch (err) {
    return createResponse({ status: "error", message: "Error verifikasi: " + err.toString() });
  }
}

function handleLogout(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    const targetUser = String(data.username || "").toLowerCase().trim();
    
    for (let i = 1; i < values.length; i++) {
      const dbUser = String(values[i][0] || "").toLowerCase().trim();
      if (dbUser === targetUser) {
        // STATUS TETAP AKTIF (Kolom H tidak diubah)
        // Keamanan logout dikelola oleh pembersihan session di browser
        
        if (data.redirect) {
          return HtmlService.createHtmlOutput("<script>window.top.location.replace('" + data.redirect + "');</script>");
        }
        
        return createResponse({ status: "success", message: "Logout berhasil" });
      }
    }
    
    if (data.redirect) {
      return HtmlService.createHtmlOutput("<script>window.top.location.replace('" + data.redirect + "');</script>");
    }
    return createResponse({ status: "error", message: "User tidak ditemukan: " + targetUser });
  } catch (err) {
    return createResponse({ status: "error", message: err.toString() });
  }
}

function handleUpdateClientData(data) {
  try {
    const ss = SpreadsheetApp.openById(data.ssId);
    const targetSS = ss.getSheets()[0];
    if (data.eventData.nama) targetSS.getRange("A1:B1").setValues([["Nama Pengantin :", data.eventData.nama || ""]]);
    if (data.eventData.s1 || data.eventData.s2 || data.eventData.s3) {
      targetSS.getRange("D1:G1").setValues([["Sesi Undangan :", data.eventData.s1 || "", data.eventData.s2 || "", data.eventData.s3 || ""]]);
    }
    if (data.eventData.tgl) targetSS.getRange("A2:B2").setValues([["Hari & Tanggal :", data.eventData.tgl || ""]]);
    if (data.eventData.lokasi) targetSS.getRange("A3:B3").setValues([["Lokasi Acara :", data.eventData.lokasi || ""]]);
    if (data.eventData.waktu) targetSS.getRange("A4:B4").setValues([["Waktu Acara :", data.eventData.waktu || ""]]);
    if (data.eventData.link) targetSS.getRange("A5:B5").setValues([["Link Invitation :", data.eventData.link || ""]]);
    
    // Simpan ke Config
    let configSheet = ss.getSheetByName("Config");
    if (configSheet) {
      if (data.eventData.waPhone) configSheet.getRange("B5").setValue(data.eventData.waPhone);
      if (data.eventData.theme) configSheet.getRange("B6").setValue(data.eventData.theme);
    }
    
    // Simpan ke InvConfig (Sheet Khusus)
    let invSheet = ss.getSheetByName("InvConfig");
    if (!invSheet) {
      invSheet = ss.insertSheet("InvConfig");
      invSheet.getRange("A1").setValue("JSON_DATA_UNDANGAN :");
    }
    if (data.eventData.invitationData) {
      invSheet.getRange("B1").setValue(JSON.stringify(data.eventData.invitationData));
      // Auto-mirror config_invitation to Supabase via server-side GAS (bypasses browser RLS issues)
      try {
        mirrorInvConfigToSupabase(data.ssId, data.eventData.invitationData);
      } catch(e) {
        console.error("Mirror to Supabase on save failed: " + e.toString());
      }
    }
    
    // Sync Metadata ke Supabase secara otomatis
    try {
      syncMetadataClientToSupabase(data.ssId, targetSS);
    } catch(mErr) {
      console.error("Sync metadata skip:", mErr.toString());
    }
    
    return createResponse({ status: "success", message: "Data acara berhasil diperbarui" });
  } catch (err) {
    console.error("handleUpdateClientData err: " + err.toString());
    return createResponse({ status: "error", message: "Gagal memperbarui data acara: " + err.toString() });
  }
}

function handleSaveInvitationConfig(data) {
  try {
    const ssId = data.ssId;
    const invData = data.invitationData || (data.eventData && data.eventData.invitationData);
    if (!ssId || !invData) {
      return createResponse({ status: "error", message: "ssId atau invitationData kosong" });
    }

    const ss = SpreadsheetApp.openById(ssId);
    let invSheet = ss.getSheetByName("InvConfig");
    if (!invSheet) {
      invSheet = ss.insertSheet("InvConfig");
      invSheet.getRange("A1").setValue("JSON_DATA_UNDANGAN :");
    }
    
    // Tulis JSON data undangan langsung ke sel B1 Sheet InvConfig
    invSheet.getRange("B1").setValue(JSON.stringify(invData));
    
    // Mirror ke Supabase table config_invitation
    try {
      mirrorInvConfigToSupabase(ssId, invData);
    } catch(mErr) {
      console.error("Mirror to Supabase failed: " + mErr.toString());
    }
    
    return createResponse({ status: "success", message: "Konfigurasi undangan berhasil disimpan di InvConfig dan Supabase" });
  } catch (err) {
    console.error("handleSaveInvitationConfig err: " + err.toString());
    return createResponse({ status: "error", message: "Gagal menyimpan InvConfig: " + err.toString() });
  }
}

function syncMetadataClientToSupabase(ssId, targetSS) {
  try {
    const sbUrl = SUPABASE_URL + "/rest/v1/metadata_client?on_conflict=ssid";
    
    const bValues = targetSS.getRange("B1:C6").getValues();
    const sValues = targetSS.getRange("E1:G1").getValues();
    
    const payload = {
      ssid: ssId,
      nama_pengantin: String(bValues[0][0] || ""),
      hari_tanggal: String(bValues[1][0] || ""),
      lokasi_acara: String(bValues[2][0] || ""),
      waktu_acara: String(bValues[3][0] || ""),
      link_invitation: String(bValues[4][0] || ""),
      format_pesan_wa: String(bValues[5][0] || ""),
      format_pesan_wa_custom: String(bValues[5][1] || ""),
      sesi_1: String(sValues[0][0] || ""),
      sesi_2: String(sValues[0][1] || ""),
      sesi_3: String(sValues[0][2] || ""),
      updated_at: new Date().toISOString()
    };
    
    // Gunakan service role key jika ada di Script Properties untuk bypass RLS
    let authKey = SUPABASE_KEY;
    try {
      const secretKey = PropertiesService.getScriptProperties().getProperty("SUPABASE_KEY");
      if (secretKey) {
        authKey = secretKey;
      }
    } catch(err) {
      console.warn("Gagal membaca SUPABASE_KEY dari properties: " + err.toString());
    }
    
    const options = {
      method: "post",
      contentType: "application/json",
      headers: {
        "apikey": authKey,
        "Authorization": "Bearer " + authKey,
        "Prefer": "resolution=merge-duplicates"
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };
    
    const res = UrlFetchApp.fetch(sbUrl, options);
    const code = res.getResponseCode();
    if (code >= 300) {
      console.error("syncMetadataClientToSupabase failed status " + code + ": " + res.getContentText());
    } else {
      console.log("syncMetadataClientToSupabase success (" + code + ")");
    }
  } catch(e) {
    console.error("syncMetadataClientToSupabase error: " + e.toString());
  }
}

// createResponse removed (using UnifiedRouter version)

// --- FUNGSI RESOLVE SUBDOMAIN (VERSI SEDERHANA) ---
function handleResolveSubdomain(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    const sub = data.subdomain.toLowerCase().trim();
    
    for (let i = 1; i < values.length; i++) {
      const colJ = String(values[i][9] || "").toLowerCase().trim();
      const colA = String(values[i][0] || "").toLowerCase().replace(/\s+/g, '').trim();
      
      // LOGIKA: Cek Kolom J dulu, jika kosong baru cek Kolom A (Akun Lama)
      const dbSub = colJ || colA; 
      const status = String(values[i][7] || "").toLowerCase().trim(); // Kolom H (Index 7)

      if (dbSub === sub) {
        if (status !== "active") {
          return createResponse({ 
            status: "error", 
            message: "Akun ini telah dinonaktifkan oleh Admin. Silakan hubungi pusat." 
          });
        }

        return createResponse({ 
          status: "success", 
          ssId: values[i][1],
          clientName: values[i][10] || values[i][0], // Nama Klien di Kolom K (Index 10) atau Kolom A
          category: values[i][8] || "wedding" // Kolom I (Index 8)
        });
      }
    }
    return createResponse({ status: "error", message: "Subdomain tidak terdaftar" });
  } catch (e) {
    return createResponse({ status: "error", message: e.toString() });
  }
}

// --- FUNGSI CEK KETERSEDIAAN SUBDOMAIN ---
function handleCheckSubdomain(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    const sub = data.subdomain.toLowerCase().replace(/[^a-z0-9]/g, '').trim();
    
    if (!sub || sub.length < 3) return createResponse({ status: "too_short" });

    for (let i = 1; i < values.length; i++) {
      const rawJ = String(values[i][9] || "").trim();
      
      if (!rawJ) continue;

      const colJ = rawJ.toLowerCase().replace(/[^a-z0-9]/g, '');
      
      // HANYA CEK KOLOM J (Subdomain)
      if (colJ === sub) {
        return createResponse({ 
          status: "taken", 
          message: "Subdomain '" + rawJ + "' sudah dimiliki oleh klien lain. Silakan coba nama lain."
        });
      }
    }
    return createResponse({ status: "available" });
  } catch (e) {
    return createResponse({ status: "error", message: e.toString() });
  }
}

// createResponse removed (using UnifiedRouter version)
function handleUploadFile(data) {
  try {
    const folderId = FOLDER_KLIEN_ID; // Default folder parent
    const ssFile = DriveApp.getFileById(data.ssId);
    const parentFolders = ssFile.getParents();
    let targetFolder = parentFolders.hasNext() ? parentFolders.next() : DriveApp.getFolderById(folderId);

    // Buat subfolder assets
    let assetFolder;
    const folders = targetFolder.getFoldersByName("InvitationAssets");
    if (folders.hasNext()) {
      assetFolder = folders.next();
    } else {
      assetFolder = targetFolder.createFolder("InvitationAssets");
      assetFolder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    }

    // Decode base64
    const contentType = data.fileData.split(",")[0].split(":")[1].split(";")[0];
    const bytes = Utilities.base64Decode(data.fileData.split(",")[1]);
    const blob = Utilities.newBlob(bytes, contentType, data.fileName);
    
    const file = assetFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    
    const url = "https://lh3.googleusercontent.com/d/" + file.getId(); // Direct image link format

    return createResponse({ status: "success", url: url });
  } catch (err) {
    return createResponse({ status: "error", message: err.toString() });
  }
}

// --- SINKRONISASI MASTER CLIENTS KE SUPABASE ---
function syncClientToSupabase(rowData) {
  try {
    const resText = syncClientToSupabaseWithResult(rowData);
    console.log("Supabase Sync Client Result: " + resText);
  } catch (e) {
    console.error("Gagal sinkronisasi ke Supabase: " + e.toString());
  }
}

function syncClientToSupabaseWithResult(rowData) {
  // FIX-409: upsert berdasar subdomain (unique, lowercase) agar beda
  // kapital username (ClaraClairyn vs claraclairyn) tidak 409.
  const sbUrl = SUPABASE_URL + "/rest/v1/clients?on_conflict=subdomain";
  
  const payload = {
    username: rowData.username,
    ssid: rowData.ssid,
    password: rowData.password,
    whatsapp: rowData.whatsapp,
    wedding_date: rowData.wedding_date,
    created_at: rowData.created_at ? new Date(rowData.created_at).toISOString() : new Date().toISOString(),
    email: rowData.email,
    status: rowData.status || "Active",
    category: rowData.category,
    subdomain: rowData.subdomain,
    client_name: rowData.client_name,
    package: rowData.package
  };

  const options = {
    method: "post",
    headers: {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY,
      "Content-Type": "application/json",
      "Prefer": "resolution=merge-duplicates" // Upsert
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const res = supabaseFetch(sbUrl, options);
  return "Status: " + res.getResponseCode() + ", Response: " + res.getContentText();
}

// --- OPSI A: retry inline + status jujur (tanpa polling boros) ---
function parseSbCode(resText) {
  try {
    var m = String(resText || "").match(/Status:\s*(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  } catch (e) { return 0; }
}

function isSbRetryable(code) {
  // Retry hanya untuk transient. 4xx (400/401/403/409) percuma di-retry.
  return code === 0 || code === 408 || code === 429 ||
    (code >= 500 && code <= 599);
}

function isSbOk(code) { return code === 200 || code === 201 || code === 204; }

// Max 3 percobaan (1 + 2 retry, jeda 2 dtk + 8 dtk). Non-retryable langsung stop.
function syncClientToSupabaseWithRetry(rowData) {
  var lastText = "";
  var lastCode = 0;
  var waits = [2000, 8000];
  for (var attempt = 1; attempt <= 3; attempt++) {
    try {
      lastText = syncClientToSupabaseWithResult(rowData);
    } catch (e) {
      lastText = "Status: 0, Response: " + e.toString();
    }
    lastCode = parseSbCode(lastText);
    if (isSbOk(lastCode)) return { code: lastCode, ok: true, raw: String(lastText).substring(0, 300) };
    if (!isSbRetryable(lastCode) || attempt === 3) {
      return { code: lastCode, ok: false, raw: String(lastText).substring(0, 300) };
    }
    try { Utilities.sleep(waits[attempt - 1] || 2000); } catch (sleepErr) {}
  }
  return { code: lastCode, ok: false, raw: String(lastText).substring(0, 300) };
}

function syncAdminPasswordToSupabase() {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const adminPassword = String(sheet.getRange(1, 11).getValue() || "").trim();
    
    if (!adminPassword) return "Admin password is empty in sheet K1";

    return syncClientToSupabaseWithResult({
      username: "admin_global",
      ssid: "",
      password: adminPassword,
      whatsapp: "",
      wedding_date: "",
      created_at: new Date().toISOString(),
      email: "",
      status: "Active",
      category: "admin",
      subdomain: "admin_global",
      client_name: "Global Admin"
    });
  } catch (e) {
    console.error("Gagal sinkronisasi admin password: " + e.toString());
    return "Error: " + e.toString();
  }
}

function syncAllClientsToSupabase() {
  const logs = [];
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    logs.push("Spreadsheet dibuka sukses. ID: " + MASTER_SS_ID);
    
    const sheets = ss.getSheets();
    logs.push("Daftar sheet yang tersedia: " + sheets.map(s => s.getName()).join(", "));
    
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    if (!sheet) {
      return "Gagal: Sheet '" + MASTER_SHEET_NAME + "' tidak ditemukan!";
    }
    
    const values = sheet.getDataRange().getValues();
    const dValues = sheet.getDataRange().getDisplayValues();
    logs.push("Total baris data (termasuk header): " + values.length);

    // 1. Sinkronisasi Password Admin
    const adminRes = syncAdminPasswordToSupabase();
    logs.push("Sync Admin Global K1: " + adminRes);

    // 2. Loop klien
    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const username = String(row[0] || "").trim();
      if (!username) {
        logs.push("Baris " + (i+1) + ": Username kosong, dilewati.");
        continue;
      }

      let createdAtVal = new Date().toISOString();
      if (row[5]) {
        try {
          createdAtVal = new Date(row[5]).toISOString();
        } catch (dateErr) {
          logs.push("Baris " + (i+1) + " (" + username + "): Format tanggal created_at '" + row[5] + "' tidak valid, menggunakan waktu sekarang.");
        }
      }

      let pwd = row[2];
      if (pwd instanceof Date) {
        pwd = dValues[i][2].replace(/\s+/g, '').toLowerCase();
      } else {
        pwd = String(pwd || "").trim();
      }

      const clientData = {
        username: username,
        ssid: String(row[1] || "").trim(),
        password: pwd,
        whatsapp: String(row[3] || "").trim(),
        wedding_date: String(row[4] || "").trim(),
        created_at: createdAtVal,
        email: String(row[6] || "").trim(),
        status: String(row[7] || "Active").trim(),
        category: String(row[8] || "wedding").trim(),
        subdomain: String(row[9] || username).trim(),
        client_name: String(row[10] || "").trim(),
        package: String(row[11] || "").trim()
      };

      try {
        const resText = syncClientToSupabaseWithResult(clientData);
        logs.push("Baris " + (i+1) + " (" + username + "): " + resText);
      } catch (syncErr) {
        logs.push("Baris " + (i+1) + " (" + username + ") Gagal: " + syncErr.toString());
      }
    }
    return "Logs:\n" + logs.join("\n");
  } catch (e) {
    return "Error Sync All Clients: " + e.toString() + "\nLogs:\n" + logs.join("\n");
  }
}

function syncAllInvitationConfigsToSupabase() {
  const logs = [];
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    if (!sheet) return "Error: Master sheet not found";
    
    const values = sheet.getDataRange().getValues();
    logs.push("Memulai sinkronisasi konfigurasi undangan untuk " + (values.length - 1) + " klien...");
    
    for (let i = 1; i < values.length; i++) {
      const username = String(values[i][0] || "").trim();
      const ssid = String(values[i][1] || "").trim();
      if (!username || !ssid) continue;
      
      try {
        const clientSS = SpreadsheetApp.openById(ssid);
        const invSheet = clientSS.getSheetByName("InvConfig");
        if (invSheet) {
          const raw = invSheet.getRange("B1").getValue();
          if (raw) {
            const data = JSON.parse(raw);
            const res = mirrorInvConfigToSupabase(ssid, data);
            logs.push(`- Klien [${username}]: Sync ` + (res.status || "failed"));
          } else {
            logs.push(`- Klien [${username}]: Sheet InvConfig kosong`);
          }
        } else {
          logs.push(`- Klien [${username}]: Sheet InvConfig tidak ditemukan`);
        }
      } catch (err) {
        logs.push(`- Klien [${username}]: Gagal dibuka/diproses. Detail: ` + err.toString());
      }
    }
    return logs.join("\n");
  } catch (e) {
    return "Error: " + e.toString() + "\n" + logs.join("\n");
  }
}

function decodeHtmlEntities_(text) {
  if (!text) return "";
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, function(_, hex) {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return ""; }
    })
    .replace(/&#(\d+);/g, function(_, dec) {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch (e) { return ""; }
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function watchAndScrapeThirdPartyWishes() {
  const logs = [];
  try {
    // 1. Fetch metadata klien dari Supabase
    const sbUrl = SUPABASE_URL + "/rest/v1/metadata_client?select=ssid,link_invitation";
    const options = {
      method: "get",
      headers: {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY
      },
      muteHttpExceptions: true
    };
    const response = supabaseFetch(sbUrl, options);
    if (response.getResponseCode() !== 200) {
      return "Gagal mengambil metadata: " + response.getContentText();
    }
    
    const clients = JSON.parse(response.getContentText());
    logs.push("Memulai pemantauan wishes untuk " + clients.length + " klien...");
    
    for (let i = 0; i < clients.length; i++) {
      const client = clients[i];
      const ssid = client.ssid;
      const link = String(client.link_invitation || "").trim();
      
      if (!ssid || !link) continue;
      
      // Deteksi jika link eksternal (bukan sapatamu.id)
      const isSapaTamu = link.includes("sapatamu.id") || link.includes("localhost");
      if (isSapaTamu) {
        continue; // Undangan internal SapaTamu sudah otomatis terintegrasi langsung
      }
      
      try {
        let wishes = [];
        
        // ─── CASE A: LEAFITATION ───
        if (link.includes("leafitation.com")) {
          const browserUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

          // 1. Fetch HTML halaman untuk mendapatkan post_id + nonce komentar
          const htmlResponse = UrlFetchApp.fetch(link, {
            muteHttpExceptions: true,
            headers: { "User-Agent": browserUa }
          });
          if (htmlResponse.getResponseCode() === 200) {
            const html = htmlResponse.getContentText();
            const postIdMatch = html.match(/[?&]post_id=(\d+)/) || html.match(/name=["']post_id["'][^>]*value=["'](\d+)/i) || html.match(/"post":(\d+)/) || html.match(/postId["']\s*:\s*(\d+)/);
            const nonceMatch = html.match(/"cuiNonce"\s*:\s*"([a-zA-Z0-9]+)"/) || html.match(/'cuiNonce'\s*:\s*'([a-zA-Z0-9]+)'/);

            if (postIdMatch && nonceMatch) {
              const postId = postIdMatch[1];
              const nonce = nonceMatch[1];
              const originMatch = link.match(/^https?:\/\/[^\/]+/);
              const origin = originMatch ? originMatch[0] : "https://invi.leafitation.com";

              // 2. WP-JSON diblokir (401), jadi pakai endpoint admin-ajax milik
              //    plugin Comments UI (leafitation-wedding) yang dipakai halaman.
              const commentRes = UrlFetchApp.fetch(origin + "/wp-admin/admin-ajax.php", {
                method: "post",
                muteHttpExceptions: true,
                headers: {
                  "User-Agent": browserUa,
                  "Referer": link
                },
                payload: {
                  action: "get_comments",
                  post_id: postId,
                  get: "1000",
                  order: "DESC",
                  nonce: nonce
                }
              });

              if (commentRes.getResponseCode() === 200) {
                const commentHtml = commentRes.getContentText();
                const commentRegex = /<a[^>]*class=["']cui-commenter-name["'][^>]*title=["']([^"']*)["'][^>]*>[\s\S]*?<div[^>]*class=["']cui-comment-text["'][^>]*>([\s\S]*?)<\/div>/gi;
                let match;
                while ((match = commentRegex.exec(commentHtml)) !== null) {
                  const author = decodeHtmlEntities_(String(match[1] || "")).replace(/\s+/g, " ").trim();
                  const content = decodeHtmlEntities_(String(match[2] || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
                  if (author && content) {
                    wishes.push({ nama: author, ucapan: content });
                  }
                }
              } else {
                logs.push(`- Klien [SSID: ${ssid}]: admin-ajax Leafitation HTTP ${commentRes.getResponseCode()}`);
              }
            } else {
              logs.push(`- Klien [SSID: ${ssid}]: post_id/nonce komentar tidak ditemukan di ${link}`);
            }
          }
        }
        // ─── CASE B: UNDGN ───
        else if (link.includes("undgn.id")) {
          // Fetch HTML dan parse DOM menggunakan regex
          const htmlResponse = UrlFetchApp.fetch(link, { muteHttpExceptions: true });
          if (htmlResponse.getResponseCode() === 200) {
            const html = htmlResponse.getContentText();
            const regex = /<h4>([^<]+)<\/h4>[\s\S]*?<div id="comments\d+" class="post-comments-comment">([\s\S]*?)<script/g;
            let match;
            while ((match = regex.exec(html)) !== null) {
              const author = String(match[1] || "").trim();
              const content = String(match[2] || "").replace(/<[^>]*>/g, '').replace(/[\r\n\t]+/g, ' ').trim();
              if (author && content && author !== "UNDGN") { // Skip credit default comments
                wishes.push({ nama: author, ucapan: content });
              }
            }
          }
        }
        
        // Jika ditemukan wishes pada link eksternal ini
        if (wishes.length > 0) {
          // Ambil daftar wishes yang sudah ada di Supabase untuk mencocokkan duplikat
          const existingUrl = SUPABASE_URL + "/rest/v1/wishes_queue?ssid=eq." + ssid + "&select=nama,ucapan";
          const existingRes = supabaseFetch(existingUrl, {
            method: "get",
            headers: {
              "apikey": SUPABASE_KEY,
              "Authorization": "Bearer " + SUPABASE_KEY
            },
            muteHttpExceptions: true
          });
          
          let existingKeys = new Set();
          if (existingRes.getResponseCode() === 200) {
            const existingList = JSON.parse(existingRes.getContentText());
            for (let k = 0; k < existingList.length; k++) {
              const key = String(existingList[k].nama).trim() + "|||" + String(existingList[k].ucapan).trim();
              existingKeys.add(key);
            }
          }
          
          let countAdded = 0;
          for (let m = 0; m < wishes.length; m++) {
            const w = wishes[m];
            const key = w.nama + "|||" + w.ucapan;
            if (!existingKeys.has(key)) {
              // Simpan ke Google Sheets & Supabase secara bersamaan menggunakan addWish
              addWish(ssid, w.nama, w.ucapan);
              countAdded++;
            }
          }
          
          if (countAdded > 0) {
            logs.push(`- Klien [SSID: ${ssid}]: Menambahkan ${countAdded} ucapan baru dari ${link}`);
          }
        }
      } catch (clientErr) {
        logs.push(`- Klien [SSID: ${ssid}]: Error memproses link ${link}. Detail: ` + clientErr.toString());
      }
    }
    const result = logs.length > 1 ? logs.join("\n") : "Tidak ada ucapan baru yang ditemukan pada link eksternal.";
    console.log(result);
    return result;
  } catch (err) {
    const errMsg = "Error watchAndScrapeThirdPartyWishes: " + err.toString();
    console.error(errMsg);
    return errMsg;
  }
}

/**
 * Backfill metadata_client untuk semua client aktif yang belum punya baris.
 * Tanpa baris ini, watchAndScrapeThirdPartyWishes tidak punya link_invitation
 * dan klien tersebut dilewati.
 */
function syncAllMetadataClients() {
  const logs = [];
  try {
    const headers = {
      "apikey": SUPABASE_KEY,
      "Authorization": "Bearer " + SUPABASE_KEY
    };

    const profileRes = supabaseFetch(SUPABASE_URL + "/rest/v1/client_public_profile?select=ssid,subdomain,client_name&status=eq.Active&limit=1000", {
      method: "get",
      headers: headers,
      muteHttpExceptions: true
    });
    if (profileRes.getResponseCode() !== 200) {
      return "Gagal mengambil client_public_profile: " + profileRes.getContentText();
    }
    const profiles = JSON.parse(profileRes.getContentText());

    const metaRes = supabaseFetch(SUPABASE_URL + "/rest/v1/metadata_client?select=ssid&limit=1000", {
      method: "get",
      headers: headers,
      muteHttpExceptions: true
    });
    const existing = new Set();
    if (metaRes.getResponseCode() === 200) {
      JSON.parse(metaRes.getContentText()).forEach(function(row) {
        if (row.ssid) existing.add(row.ssid);
      });
    }

    let synced = 0;
    for (let i = 0; i < profiles.length; i++) {
      const client = profiles[i];
      const ssid = String(client.ssid || "").trim();
      if (!ssid || existing.has(ssid)) continue;

      try {
        const ss = SpreadsheetApp.openById(ssid);
        const sheet = ss.getSheets()[0];
        const firstLabel = String(sheet.getRange("A1").getValue() || "");
        if (firstLabel.indexOf("Nama Pengantin") === -1) {
          logs.push(`- ${client.subdomain || ssid}: dilewati (format Sheet1 tidak dikenali)`);
          continue;
        }
        syncMetadataClientToSupabase(ssid, sheet);
        existing.add(ssid);
        synced++;
        logs.push(`- ${client.subdomain || ssid}: metadata disinkronkan`);
      } catch (e) {
        logs.push(`- ${client.subdomain || ssid}: GAGAL - ${e.toString()}`);
      }
    }

    return `Backfill metadata selesai: ${synced} client baru.\n` + logs.join("\n");
  } catch (e) {
    return "Error syncAllMetadataClients: " + e.toString();
  }
}

function setupWishesWatcherTrigger() {
  try {
    // Hapus trigger lama jika ada
    const triggers = ScriptApp.getProjectTriggers();
    for (let i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === "watchAndScrapeThirdPartyWishes") {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }
    // Buat trigger baru setiap 10 menit
    ScriptApp.newTrigger("watchAndScrapeThirdPartyWishes")
      .timeBased()
      .everyMinutes(10)
      .create();
    
    const msg = "Trigger otomatis berhasil dibuat! Script memantau wishes dari link eksternal setiap 10 menit.";
    console.log(msg);
    return msg;
  } catch(e) {
    const errMsg = "Gagal membuat trigger: " + e.toString();
    console.error(errMsg);
    return errMsg;
  }
}

/**
 * GENERATE SNAP TOKEN DARI MIDTRANS API
 */
function handleCreateMidtransTransaction(data) {
  try {
    const subdomain = data.subdomain.toLowerCase().replace(/[^a-z0-9]/g, '');
    const timestamp = Utilities.formatDate(new Date(), "GMT+7", "yyyyMMddHHmmss");
    const orderId = "SAPATAMU-" + subdomain + "-" + timestamp;

    const midtransUrl = MIDTRANS_IS_PRODUCTION 
      ? "https://app.midtrans.com/snap/v1/transactions"
      : "https://app.sandbox.midtrans.com/snap/v1/transactions";

    // Setup payload transaksi
    const payload = {
      transaction_details: {
        order_id: orderId,
        gross_amount: Number(data.price)
      },
      item_details: [{
        id: data.packageName.toLowerCase(),
        price: Number(data.price),
        quantity: 1,
        name: "Paket SapaTamu - " + data.packageName
      }],
      customer_details: {
        first_name: data.clientName,
        email: data.email,
        phone: data.whatsapp
      }
    };

    // Base64 Authorization Header: Server Key + ":"
    const authHeader = "Basic " + Utilities.base64Encode(MIDTRANS_SERVER_KEY + ":");

    const options = {
      method: "post",
      contentType: "application/json",
      headers: {
        "Authorization": authHeader,
        "Accept": "application/json"
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    const response = UrlFetchApp.fetch(midtransUrl, options);
    const resText = response.getContentText();
    const resJson = JSON.parse(resText);

    if (response.getResponseCode() === 200 || response.getResponseCode() === 201) {
      return createResponse({
        status: "success",
        token: resJson.token,
        redirect_url: resJson.redirect_url,
        order_id: orderId
      });
    } else {
      return createResponse({
        status: "error",
        message: "Midtrans API Error: " + (resJson.error_messages ? resJson.error_messages.join(", ") : resText)
      });
    }
  } catch (err) {
    return createResponse({
      status: "error",
      message: "Exception generating transaction: " + err.toString()
    });
  }
}

// --- SYNC DARI SUPABASE KE SPREADSHEET (BACKGROUND) ---
function handleSyncFromSupabase(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    let rowIndex = -1;
    const targetSub = String(data.username || "").toLowerCase();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]).toLowerCase() === targetSub) { rowIndex = i + 1; break; }
    }
    if (rowIndex === -1) return createResponse({ status: "error", message: "Client tidak ditemukan di Spreadsheet" });
    const c = data.data;
    const orig = values[rowIndex - 1];
    const newRow = [
      c.username !== undefined ? c.username : orig[0], 
      orig[1], // ssid jangan dioverwrite dari payload karena tidak editable
      c.password !== undefined ? c.password : orig[2],
      c.whatsapp !== undefined ? c.whatsapp : orig[3], 
      c.wedding_date !== undefined ? c.wedding_date : orig[4], 
      orig[5], // created_at
      c.email !== undefined ? c.email : orig[6], 
      c.status !== undefined ? c.status : orig[7], 
      c.category !== undefined ? c.category : orig[8],
      c.subdomain !== undefined ? c.subdomain : orig[9], 
      c.client_name !== undefined ? c.client_name : orig[10],
      c.package !== undefined ? c.package : (orig[11] || ""),
      orig[12] || "" // event date m
    ];
    sheet.getRange(rowIndex, 1, 1, 13).setValues([newRow]);
    return createResponse({ status: "success", message: "Data client disinkronkan ke Spreadsheet" });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal sync ke Spreadsheet: " + err.toString() });
  }
}

// --- FUNGSI UPGRADE PAKET ---
function handleUpgradePackage(data) {
  try {
    const ss = SpreadsheetApp.openById(MASTER_SS_ID);
    const sheet = ss.getSheetByName(MASTER_SHEET_NAME);
    const values = sheet.getDataRange().getValues();
    let rowIndex = -1;
    const targetSub = String(data.username || "").toLowerCase();
    
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]).toLowerCase() === targetSub || String(values[i][9]).toLowerCase() === targetSub) { 
        rowIndex = i + 1; 
        break; 
      }
    }
    
    if (rowIndex === -1) return createResponse({ status: "error", message: "Client tidak ditemukan di Spreadsheet" });
    
    const orig = values[rowIndex - 1];
    const newPackage = data.newPackage;

    // ── SERVER-SIDE DOWNGRADE CHECK ──
    function getServerPackageTier(pkgName) {
      var tierMap = {
        'standard': 1, 'e-invitation standard': 1, 'e-inv standard': 1,
        'premium': 2,  'e-invitation premium': 2,  'e-inv premium': 2,
        'bronze': 3,   'bronze guestbook': 3,
        'silver': 4,   'silver guestbook': 4,
        'gold': 5,     'gold guestbook': 5,
        'exclusive': 6, 'exclusive collaboration': 6,
        'deluxe': 7,   'deluxe collaboration': 7,
        'platinum': 7, 'platinum collaboration': 7,
        'collaboration': 6, 'b2b': 6
      };
      var key = String(pkgName || '').toLowerCase().trim();
      if (tierMap[key] !== undefined) return tierMap[key];
      var keys = Object.keys(tierMap);
      for (var k = 0; k < keys.length; k++) {
        if (key.indexOf(keys[k]) !== -1 || keys[k].indexOf(key) !== -1) return tierMap[keys[k]];
      }
      return 0;
    }

    var currentPkg = String(orig[11] || '');  // Column L = index 11 = current package
    var currentTier = getServerPackageTier(currentPkg);
    var newTier = getServerPackageTier(newPackage);

    if (newTier <= currentTier) {
      return createResponse({ status: "error", message: "Tidak dapat downgrade atau memilih paket yang sama." });
    }
    if (newTier === 0) {
      return createResponse({ status: "error", message: "Nama paket tidak valid: " + newPackage });
    }
    
    // Update Kolom L (index 11) dengan paket baru
    sheet.getRange(rowIndex, 12).setValue(newPackage);
    
    // Sync ke Supabase
    try {
      syncClientToSupabase({
        username: orig[0],
        ssid: orig[1],
        password: orig[2],
        whatsapp: orig[3],
        wedding_date: orig[4],
        created_at: orig[5] ? new Date(orig[5]).toISOString() : new Date().toISOString(),
        email: orig[6],
        status: orig[7],
        category: orig[8],
        subdomain: orig[9],
        client_name: orig[10],
        package: newPackage
      });
    } catch (e) {
      console.error("Gagal sync upgrade ke Supabase: " + e.toString());
    }

    // Kirim Email Upgrade
    if (orig[6]) { 
      const emailHtml = `
      <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 30px; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.05);">
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="color: #E07B7B; margin: 0; font-size: 28px; font-weight: 800;">SapaTamu.ku</h2>
          <p style="color: #8C7560; font-size: 14px; margin-top: 5px;">Upgrade Layanan Berhasil</p>
        </div>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Halo <b>${orig[10] || orig[0]}</b>,</p>
        <p style="color: #4A3F35; font-size: 16px; line-height: 1.5;">Pembayaran upgrade layanan Anda telah kami verifikasi. Layanan akun Anda kini telah berhasil ditingkatkan!</p>
        
        <div style="background-color: #FFF9F6; border: 1px solid #F0E6DE; padding: 20px; border-radius: 8px; margin: 25px 0;">
          <h3 style="margin-top:0; color: #E07B7B; font-size: 16px;">Detail Baru Anda:</h3>
          <ul style="color: #4A3F35; font-size: 14px; padding-left: 20px; line-height: 1.8;">
            <li><b>Username:</b> ${orig[0]}</li>
            <li><b>Paket Baru:</b> ${newPackage}</li>
          </ul>
        </div>
        
        <div style="text-align: center; margin: 35px 0;">
          <a href="https://sapatamuku-creator.github.io/mastersapatamuku/login.html" style="background-color: #E07B7B; color: #ffffff; padding: 14px 28px; text-decoration: none; font-size: 16px; font-weight: bold; border-radius: 8px; display: inline-block;">Kembali ke Dashboard</a>
        </div>
        
        <hr style="border: none; border-top: 1px solid #F0E6DE; margin: 30px 0;">
        <p style="color: #9ca3af; font-size: 12px; text-align: center;">Terima kasih atas kepercayaan Anda pada SapaTamu.ku.</p>
      </div>`;

      try {
        GmailApp.sendEmail(
          orig[6], 
          "SapaTamu.ku - Upgrade Layanan Berhasil!", 
          `Akun Anda telah di-upgrade ke paket: ${newPackage}.`,
          { name: "SapaTamu Billing", htmlBody: emailHtml }
        );
      } catch (e) {
        console.error("Gagal kirim email upgrade: " + e.toString());
      }
    }
    
    return createResponse({ status: "success", message: "Upgrade berhasil!" });
  } catch (err) {
    return createResponse({ status: "error", message: "Gagal memproses upgrade: " + err.toString() });
  }
}

/**
 * Pembersihan otomatis data demo (30 hari)
 * Dijalankan dengan trigger waktu (Time-driven trigger) harian
 */
function cleanDemoData30Days() {
  const DEMO_SSID = "1URVle0-ptX2kyxR99E6HJruIkwuwcE5zES4k8BYnoJU";
  const DEMO_USERNAME = "akundemo";
  const retentionDays = 30;
  const cutoffTime = new Date();
  cutoffTime.setDate(cutoffTime.getDate() - retentionDays);
  
  console.log("Memulai pembersihan otomatis data demo. Batas tanggal: " + cutoffTime.toISOString());

  let messageLog = [];

  // 1. Bersihkan Spreadsheet Demo
  try {
    const ss = SpreadsheetApp.openById(DEMO_SSID);
    const sheets = ss.getSheets();
    
    sheets.forEach(sheet => {
      const sheetName = sheet.getName();
      // Lewati sheet config/pengaturan jika ada, fokus ke daftar tamu
      if (sheetName.toLowerCase().includes("config") || sheetName.toLowerCase().includes("setting")) {
        return;
      }
      
      const lastRow = sheet.getLastRow();
      if (lastRow <= 1) return; // Kosong atau hanya header
      
      const values = sheet.getDataRange().getValues();
      const headers = values[0];
      
      // Cari kolom tanggal pembuatan / created_at / timestamp
      let dateColIdx = -1;
      for (let j = 0; j < headers.length; j++) {
        const hName = String(headers[j]).toLowerCase();
        if (hName.includes("timestamp") || hName.includes("waktu") || hName.includes("created") || hName.includes("tanggal")) {
          dateColIdx = j;
          break;
        }
      }
      
      // Jika tidak ditemukan, default ke kolom pertama
      if (dateColIdx === -1) {
        dateColIdx = 0;
      }
      
      let deleteCount = 0;
      // Loop dari bawah ke atas agar index baris tidak rusak setelah didelete
      for (let i = lastRow; i >= 2; i--) {
        const cellValue = values[i - 1][dateColIdx];
        let rowDate = null;
        
        if (cellValue instanceof Date) {
          rowDate = cellValue;
        } else if (cellValue) {
          rowDate = new Date(cellValue);
        }
        
        if (rowDate && !isNaN(rowDate.getTime())) {
          if (rowDate < cutoffTime) {
            sheet.deleteRow(i);
            deleteCount++;
          }
        }
      }
      messageLog.push(`Sheet "${sheetName}": Dihapus ${deleteCount} baris data lama.`);
    });
  } catch (e) {
    messageLog.push("Gagal membersihkan Spreadsheet Demo: " + e.toString());
  }

  // 2. Bersihkan Supabase Table `tamu`
  try {
    const cutoffStr = cutoffTime.toISOString();
    const url = `${SUPABASE_URL}/rest/v1/tamu?ssid=eq.${DEMO_SSID}&created_at=lt.${cutoffStr}`;
    const options = {
      method: "delete",
      headers: {
        "apikey": SUPABASE_KEY,
        "Authorization": "Bearer " + SUPABASE_KEY
      }
    };
    const response = supabaseFetch(url, options);
    const code = response.getResponseCode();
    messageLog.push(`Supabase cleanup response code: ${code}`);
  } catch (e) {
    messageLog.push("Gagal membersihkan database Supabase: " + e.toString());
  }

  return messageLog.join(" | ");
}

// ============================================================
// AUTO-SYNC MASTER SHEET -> SUPABASE (OPSI A: inline retry + onEdit realtime)
// Timer 10 mnt DIMATIKAN. Safety net opsional via setupMasterNightlySafety().
// Reuse syncClientToSupabaseWithResult() — tanpa endpoint baru.
// ============================================================

// Helper: bangun clientData dari 1 baris Master (kolom A-M, index 0-12).
// Disamakan dengan parsing di syncAllClientsToSupabase().
function buildMasterClientData(row, dRow) {
  var username = String(row[0] || "").trim();
  if (!username) return null;

  var createdAtVal = new Date().toISOString();
  if (row[5]) {
    try {
      createdAtVal = new Date(row[5]).toISOString();
    } catch (dateErr) {
      // fallback: waktu sekarang (sama seperti bulk sync)
    }
  }

  var pwd = row[2];
  if (pwd instanceof Date) {
    pwd = String((dRow && dRow[2]) || "").replace(/\s+/g, '').toLowerCase();
  } else {
    pwd = String(pwd || "").trim();
  }

  return {
    username: username,
    ssid: String(row[1] || "").trim(),
    password: pwd,
    whatsapp: String(row[3] || "").trim(),
    wedding_date: String(row[4] || "").trim(),
    created_at: createdAtVal,
    email: String(row[6] || "").trim(),
    status: String(row[7] || "Active").trim(),
    category: String(row[8] || "wedding").trim(),
    subdomain: String(row[9] || username).trim(),
    client_name: String(row[10] || "").trim(),
    package: String(row[11] || "").trim()
  };
}

// Installable onEdit: edit manual di Master Sheet langsung push baris itu.
// Catatan: edit via API/appendRow TIDAK memicu onEdit — ditangkap timer.
function handleMasterEdit(e) {
  try {
    if (!e || !e.range || !e.source) return;
    var srcId = "";
    try { srcId = e.source.getId(); } catch (idErr) { return; }
    if (srcId !== MASTER_SS_ID) return;

    var sheet = e.range.getSheet();
    if (!sheet || sheet.getName() !== MASTER_SHEET_NAME) return;

    var editedRow = e.range.getRow();
    if (editedRow <= 1) return; // header + password admin K1

    var ss = SpreadsheetApp.openById(MASTER_SS_ID);
    var sh = ss.getSheetByName(MASTER_SHEET_NAME);
    var lastCol = Math.min(Math.max(sh.getLastColumn(), 12), 13);
    var values = sh.getRange(editedRow, 1, 1, lastCol).getValues()[0];
    var dValues = sh.getRange(editedRow, 1, 1, lastCol).getDisplayValues()[0];

    var clientData = buildMasterClientData(values, dValues);
    if (!clientData) return;

    // OPSI A: realtime per-baris (1 call + retry transient), bukan full-scan.
    var sbOne = syncClientToSupabaseWithRetry(clientData);
    console.log("Auto-sync onEdit [" + clientData.username + "]: code=" + sbOne.code + " ok=" + sbOne.ok + " " + sbOne.raw);
  } catch (err) {
    console.error("handleMasterEdit error: " + err.toString());
  }
}

// Safety net manual/harian: full sync Master -> clients.
// Dipakai via setupMasterNightlySafety() atau Run manual; bukan timer 10 mnt.
function autoSyncMasterClientsTimed() {
  try {
    var result = syncAllClientsToSupabase();
    console.log("Auto-sync timed Master->Supabase selesai. " + result);
    return result;
  } catch (err) {
    var msg = "autoSyncMasterClientsTimed error: " + err.toString();
    console.error(msg);
    return msg;
  }
}

// OPSI A: hanya onEdit realtime (1 call per edit). Timer 10 mnt DIMATIKAN agar tidak boros.
// Jalankan SEKALI di editor setelah deploy untuk migrasi dari opsi C.
function setupMasterAutoSyncTrigger() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      var fn = triggers[i].getHandlerFunction();
      if (fn === "handleMasterEdit" || fn === "autoSyncMasterClientsTimed") {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }

    var masterSs = SpreadsheetApp.openById(MASTER_SS_ID);
    ScriptApp.newTrigger("handleMasterEdit")
      .forSpreadsheet(masterSs)
      .onEdit()
      .create();

    var msg = "Master auto-sync OPSI A: onEdit AKTIF, timer 10 mnt DIMATIKAN. Inline retry 2x di tiap aksi.";
    console.log(msg);
    return msg;
  } catch (e) {
    var errMsg = "Gagal pasang Master auto-sync: " + e.toString();
    console.error(errMsg);
    return errMsg;
  }
}

// Safety net opsional: full-scan 1x sehari jam 03:00 (bukan tiap 10 mnt).
// Jalankan manual hanya jika butuh jaring pengaman (mis. tutup tab saat retry).
function setupMasterNightlySafety() {
  try {
    var triggers = ScriptApp.getProjectTriggers();
    for (var i = 0; i < triggers.length; i++) {
      if (triggers[i].getHandlerFunction() === "autoSyncMasterClientsTimed") {
        ScriptApp.deleteTrigger(triggers[i]);
      }
    }
    ScriptApp.newTrigger("autoSyncMasterClientsTimed")
      .timeBased()
      .everyDays(1)
      .atHour(3)
      .create();
    var msg = "Safety net AKTIF: full-scan 1x sehari jam 03:00.";
    console.log(msg);
    return msg;
  } catch (e) {
    var errMsg = "Gagal pasang safety net: " + e.toString();
    console.error(errMsg);
    return errMsg;
  }
}
