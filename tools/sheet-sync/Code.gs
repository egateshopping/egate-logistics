/**
 * Egate: copies the "Egate Customers Orders" sheet into the database every 15 minutes.
 *
 * It sends each line with its status colour to crm_ingest, then crm_apply_sheet rebuilds
 * customers and orders. Payment, delivery and customer details that staff enter in the app
 * are never overwritten by this sync.
 *
 * Setup, once, as a standalone project of an account that can open the sheet
 * (script.google.com > New project), so the account is the script's own developer:
 *   1. Paste this file, save.
 *   2. Run setupToken and accept the permissions. It makes a private token, keeps it in this
 *      script's properties, and logs only its fingerprint (SHA-256).
 *   3. In the Supabase SQL editor register the fingerprint:
 *        insert into public.crm_ingest_tokens(label, token_hash) values ('sheet sync', '<fingerprint>');
 *   4. Run installTrigger.
 */
const SUPABASE_URL = 'https://bmyrmlsqlxdmpiznjqbb.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_zBiXqly3R_cgYe3M4oYc3w_O0YqSwJ0';
const SHEET_ID = '1IMChG1u1KWLWjDyTE7kT7D35xz05jPifI5cp9bDvKto'; // Egate Customers Orders
const TABS = { orders: 'Orders', alibaba: 'Ali Baba' };
const FIRST_DATA_ROW = 6;
const STATUS_COLUMN = 10; // J

function syncEgate() {
  const token = PropertiesService.getScriptProperties().getProperty('EGATE_SYNC_TOKEN');
  if (!token) throw new Error('Add EGATE_SYNC_TOKEN under Project settings > Script properties.');
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const report = [];
  Object.keys(TABS).forEach((source) => {
    const sh = ss.getSheetByName(TABS[source]);
    if (!sh) return;
    const n = sh.getLastRow() - FIRST_DATA_ROW + 1;
    if (n < 1) return;
    const width = Math.max(sh.getLastColumn(), 20);
    const values = sh.getRange(FIRST_DATA_ROW, 1, n, width).getDisplayValues();
    const colours = sh.getRange(FIRST_DATA_ROW, STATUS_COLUMN, n, 1).getBackgrounds();
    const rows = [];
    values.forEach((r, i) => {
      const no = String(r[0]).trim();
      if (!/^\d+$/.test(no)) return;
      rows.push([no, String(colours[i][0]).replace('#', ''), r.map(String)]);
    });
    let changed = 0;
    for (let i = 0; i < rows.length; i += 500) {
      changed += Number(rpc_('crm_ingest', { p_token: token, p_source: source, p_rows: rows.slice(i, i + 500) }));
    }
    const applied = changed > 0 ? rpc_('crm_apply_sheet', { p_source: source, p_token: token }) : 'no changes';
    report.push(source + ': ' + changed + ' changed lines, ' + JSON.stringify(applied));
  });
  console.log(report.join('\n'));
}

function rpc_(name, body) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: PUBLISHABLE_KEY },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() >= 300) throw new Error(name + ' failed: ' + res.getResponseCode() + ' ' + res.getContentText());
  return JSON.parse(res.getContentText());
}

function setupToken() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('EGATE_SYNC_TOKEN');
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('EGATE_SYNC_TOKEN', token);
  }
  const hex = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8)
    .map((b) => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  console.log('Fingerprint: ' + hex.match(/.{8}/g).join(' '));
}

function installTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'syncEgate')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncEgate').timeBased().everyMinutes(15).create();
  syncEgate();
}
