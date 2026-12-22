/**
 * NCETA-2027 Paper Management System (server side)
 * Runs inside a Google Sheet: Extensions > Apps Script.
 * Papers, reviewers and reviews live in the sheet; files live in a private Drive folder.
 */

/* Leave empty when this script was opened from the sheet (Extensions > Apps Script).
   For a standalone script, put the sheet's ID here: the long part of its address between /d/ and /edit. */
var SHEET_ID = '';

var TABS = {
  Papers: ['ID', 'Submitted', 'Title', 'Abstract', 'Track', 'Authors', 'Contact', 'Email', 'Phone', 'Affiliation',
    'FileId', 'BlindFileId', 'Similarity', 'Status', 'Note', 'DecidedOn', 'NotifiedOn', 'CameraFileId', 'CameraOn',
    'FeePaid', 'Token', 'SourceKey', 'ConflictDomains'],
  Reviewers: ['ID', 'Name', 'Email', 'Affiliation', 'Tracks', 'Max', 'Active', 'Token'],
  Reviews: ['ID', 'PaperID', 'ReviewerID', 'AssignedOn', 'InvitedOn', 'RemindedOn', 'State', 'Originality', 'Technical',
    'Contribution', 'Methodology', 'Relevance', 'Score', 'Recommendation', 'Confidence', 'ToAuthors', 'ToChair', 'SubmittedOn'],
  Settings: ['Key', 'Value', 'Meaning'],
  Log: ['When', 'Who', 'What']
};

var DEFAULTS = [
  ['ConferenceShort', 'NCETA-2027', 'Short name used in emails and headings'],
  ['ConferenceName', 'National Conference on Emerging Trends and Applications', 'Full name'],
  ['IdPrefix', 'NCETA27-P', 'Start of every paper ID'],
  ['FirstNumber', '101', 'Number given to the first paper'],
  ['Tracks', ['Agentic AI Architectures, Planning & Autonomous Decision-Making',
    'Large Language Models (LLMs) & Multi-Agent Systems',
    'Machine Learning & Deep Learning Algorithms and Optimization',
    'Computer Vision & Natural Language Processing',
    'AI in Healthcare, Agriculture & Smart Infrastructure',
    'Reinforcement Learning & Robotics',
    'Edge AI, IoT & Energy-Aware Intelligent Systems',
    'Quantum Machine Learning & Quantum-Inspired AI Algorithms',
    'AI Ethics, Explainability, Security & Governance'].join('\n'), 'One track per line'],
  ['ImportantDates', ['Paper submission: 26 December 2026', 'Acceptance: 31 December 2026', 'Camera-ready paper: 4 January 2027', 'Conference: 7-8 January 2027'].join('\n'), 'Shown on the home page, one per line'],
  ['SubmissionsOpen', 'No', 'Yes or No: can authors submit on the public page?'],
  ['ReviewsPerPaper', '2', 'Reviewers needed for each paper'],
  ['ReviewDeadline', '29 December 2026', 'Shown to reviewers'],
  ['CameraReadyDeadline', '4 January 2027', 'Shown to accepted authors'],
  ['SimilarityLimit', '10', 'Highest similarity % allowed'],
  ['AcceptScore', '3.5', 'Average score (out of 5) at which the system suggests acceptance'],
  ['RejectScore', '2.5', 'Average score below which the system suggests rejection'],
  ['BlockSameInstitution', 'Yes', 'Yes or No: stop reviewers getting papers from their own institution'],
  ['OrganiserEmails', '', 'Convenors\' emails, separated by commas. Their own papers are flagged.'],
  ['EmailMode', 'Test', 'Off, Test (every email goes only to you) or Live'],
  ['ReplyTo', '', 'Address that receives replies from authors and reviewers'],
  ['SiteUrl', 'https://vadlashiva.github.io/nceta2027/papers/', 'Address of the site on GitHub Pages. Used in every email link.']
];

var CRITERIA = ['Originality', 'Technical', 'Contribution', 'Methodology', 'Relevance'];
var RECS = ['Accept', 'Minor revision', 'Major revision', 'Reject'];
var DECISIONS = ['Accepted', 'Revision required', 'Rejected', 'Withdrawn'];
var MAX_MB = 10;

/* ---------- setup and page ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Conference')
    .addItem('1. Set up (run once)', 'setup')
    .addItem('2. Show my chair link', 'showChairLink')
    .addItem('Replace chair link', 'replaceChairLink')
    .addToUi();
}

function setup() {
  var ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('SHEET_ID', ss.getId());
  MEMO = { sheets: {}, rows: {} };
  Object.keys(TABS).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh) { sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]); return; } // adds columns from a newer version
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, sh.getMaxRows(), TABS[name].length).setNumberFormat('@');
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  var have = settings_();
  DEFAULTS.forEach(function (d) { if (!(d[0] in have)) add_('Settings', { Key: d[0], Value: d[1], Meaning: d[2] }); });
  if (!props.getProperty('CHAIR_KEY')) props.setProperty('CHAIR_KEY', token_());
  if (!props.getProperty('FOLDER_ID')) props.setProperty('FOLDER_ID', DriveApp.createFolder('NCETA-2027 Papers (private)').getId());
}

function showChairLink() {
  var key = PropertiesService.getScriptProperties().getProperty('CHAIR_KEY');
  if (!key) throw new Error('Run setup first.');
  var link = link_(settings_(), 'p=chair&t=' + key);
  if (SHEET_ID) return emailChairLink_(link); // a standalone script has no sheet window to show it in
  SpreadsheetApp.getUi().alert('Keep this link private. Anyone who has it can manage the conference.\n\n' + link);
}

function emailChairLink_(link) {
  MailApp.sendEmail({ to: owner_(), subject: 'Your private chair link for the paper system', body: 'Keep this link private. Anyone who has it can manage the conference.\n\n' + link });
}

function replaceChairLink() {
  PropertiesService.getScriptProperties().setProperty('CHAIR_KEY', token_());
  showChairLink();
}

/* The pages are on GitHub Pages. This script only answers their requests. */
function doGet() {
  return ContentService.createTextOutput('The NCETA-2027 paper service is running. Copy this page\'s address into papers/config.js on GitHub.');
}

function doPost(e) {
  var q = {};
  try { q = JSON.parse(e.postData.contents); } catch (err) { /* api() answers "Unknown request" */ }
  return ContentService.createTextOutput(api(String(q.action || ''), q.args)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- one entry point for the page ---------- */

var WRITES = ['submit', 'camera', 'rvSave', 'rvDecline', 'chAddReviewers', 'chReviewer', 'chAuto', 'chAssign', 'chUnassign',
  'chPaper', 'chDecide', 'chImport', 'chSettings', 'chSend', 'chBlind'];

function api(action, a) {
  var lock = null;
  try {
    a = a || {};
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) throw new Error('Unknown request.');
    if (/^ch/.test(action)) chair_(a.t);
    if (WRITES.indexOf(action) >= 0) { lock = LockService.getScriptLock(); lock.waitLock(25000); }
    MEMO = { sheets: {}, rows: {} }; // read fresh data once we hold the lock
    return JSON.stringify({ ok: true, data: ACTIONS[action](a) });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String(err.message || err) });
  } finally {
    if (lock) { SpreadsheetApp.flush(); lock.releaseLock(); }
  }
}

function chair_(t) {
  var key = PropertiesService.getScriptProperties().getProperty('CHAIR_KEY');
  if (!key || t !== key) throw new Error('This chair link is not valid. Open the sheet and choose Conference > Show my chair link.');
}

function reviewer_(t) {
  var r = t && rows_('Reviewers').filter(function (x) { return x.Token === t; })[0];
  if (!r || r.Active === 'No') throw new Error('This reviewer link is not valid. Please ask the conference chair for a new one.');
  return r;
}

function author_(a) {
  var p = rows_('Papers').filter(function (x) {
    return x.ID.toUpperCase() === clean_(a.id).toUpperCase() &&
      ((a.t && x.Token === a.t) || (a.email && x.Email.toLowerCase() === clean_(a.email).toLowerCase()));
  })[0];
  if (!p) throw new Error('No paper matches that ID and email. Check both and try again.');
  return p;
}

var ACTIONS = {

  config: function () {
    var s = settings_();
    return { short: s.ConferenceShort, name: s.ConferenceName, tracks: tracks_(s), open: yes_(s.SubmissionsOpen), maxMb: MAX_MB, dates: (s.ImportantDates || '').split('\n').filter(String) };
  },

  /* ----- authors ----- */

  submit: function (a) {
    var s = settings_();
    if (!yes_(s.SubmissionsOpen)) throw new Error('Paper submission is closed.');
    throttle_();
    var p = {
      Title: clean_(a.title, 300), Abstract: clean_(a.abstract, 5000), Track: clean_(a.track, 200), Authors: clean_(a.authors, 1000),
      Contact: clean_(a.contact, 120), Email: clean_(a.email, 150), Phone: clean_(a.phone, 30), Affiliation: clean_(a.affiliation, 300),
      ConflictDomains: clean_(a.conflicts, 500).toLowerCase()
    };
    ['Title', 'Abstract', 'Track', 'Authors', 'Contact', 'Email', 'Affiliation'].forEach(function (k) {
      if (!p[k]) throw new Error('Please fill in: ' + k.toLowerCase() + '.');
    });
    if (!email_(p.Email)) throw new Error('Please enter a valid email address.');
    if (tracks_(s).indexOf(p.Track) < 0) throw new Error('Please choose a track from the list.');
    if (p.Abstract.length < 40) throw new Error('The abstract is too short.');
    var dup = rows_('Papers').filter(function (x) { return norm_(x.Title) === norm_(p.Title) && x.Status !== 'Withdrawn'; })[0];
    if (dup) throw new Error('A paper with this title has already been submitted.');
    p.ID = nextId_(s);
    p.FileId = saveFile_(a.file, p.ID);
    p.Submitted = now_(); p.Status = 'Submitted'; p.Token = token_(); p.SourceKey = 'website';
    add_('Papers', p);
    log_(p.Email, 'Submitted ' + p.ID);
    var warn = '';
    try {
      mail_(p.Email, s.ConferenceShort + ': we received your paper ' + p.ID, 'Dear ' + p.Contact + ',\n\nThank you for submitting "' + p.Title +
        '" to ' + s.ConferenceName + '. Your paper ID is ' + p.ID + '.\n\nYou can follow its progress here:\n' + authorLink_(p, s) + sign_(s), s);
    } catch (err) { warn = 'The confirmation email could not be sent, so please note your paper ID.'; }
    return { id: p.ID, email: p.Email, warn: warn };
  },

  status: function (a) { return authorView_(author_(a)); },

  camera: function (a) {
    var p = author_(a);
    if (p.Status !== 'Accepted' || !p.NotifiedOn) throw new Error('Camera-ready upload opens after your paper is accepted.');
    var id = saveFile_(a.file, p.ID + '-camera-ready');
    set_('Papers', p.ID, { CameraFileId: id, CameraOn: now_() });
    log_(p.Email, 'Camera-ready uploaded for ' + p.ID);
    return authorView_(author_(a));
  },

  /* A reviewer who lost the link asks for it by email. The answer never says whether the address is known. */
  rvLink: function (a) {
    var e = clean_(a.email, 150).toLowerCase(), s = settings_(), c = CacheService.getScriptCache();
    if (!email_(e)) throw new Error('Please enter a valid email address.');
    var r = rows_('Reviewers').filter(function (x) { return x.Email.toLowerCase() === e && x.Active !== 'No'; })[0];
    if (r && !c.get('link-' + r.ID)) {
      c.put('link-' + r.ID, '1', 600);
      mail_(r.Email, s.ConferenceShort + ': your reviewer link', 'Dear ' + r.Name + ',\n\nHere is your private review page:\n' + link_(s, 'p=review&t=' + r.Token) + '\n\nPlease do not share it.' + sign_(s), s);
    }
    return true;
  },

  /* ----- reviewers: never sent author names, emails or affiliations ----- */

  rvHome: function (a) {
    var r = reviewer_(a.t), s = settings_(), papers = index_(rows_('Papers'));
    return {
      name: r.Name, deadline: s.ReviewDeadline, criteria: CRITERIA, recs: RECS,
      items: rows_('Reviews').filter(function (v) { return v.ReviewerID === r.ID && v.State !== 'Declined' && papers[v.PaperID] && papers[v.PaperID].Status !== 'Withdrawn'; })
        .map(function (v) {
          var p = papers[v.PaperID];
          return { id: v.ID, paper: p.ID, title: p.Title, abstract: p.Abstract, track: p.Track, hasFile: !!(p.BlindFileId || p.FileId),
            locked: !!p.DecidedOn, done: v.State === 'Completed', review: v.State === 'Completed' ? pick_(v, CRITERIA.concat(['Recommendation', 'Confidence', 'ToAuthors', 'ToChair'])) : null };
        })
    };
  },

  rvFile: function (a) {
    var v = own_(reviewer_(a.t), a.id), p = find_('Papers', v.PaperID);
    return readFile_(p.BlindFileId || p.FileId, p.ID);
  },

  rvSave: function (a) {
    var r = reviewer_(a.t), v = own_(r, a.id), p = find_('Papers', v.PaperID), f = a.review || {}, out = {}, sum = 0;
    if (v.State === 'Declined') throw new Error('You declined this paper.');
    if (p.DecidedOn) throw new Error('A decision has been made on this paper, so the review can no longer be changed.');
    CRITERIA.forEach(function (c) {
      var n = Number(f[c]);
      if (!(n >= 1 && n <= 5 && n % 1 === 0)) throw new Error('Please score every criterion from 1 to 5.');
      out[c] = String(n); sum += n;
    });
    if (RECS.indexOf(f.Recommendation) < 0) throw new Error('Please choose a recommendation.');
    if (['Low', 'Medium', 'High'].indexOf(f.Confidence) < 0) throw new Error('Please say how confident you are.');
    out.ToAuthors = clean_(f.ToAuthors, 8000); out.ToChair = clean_(f.ToChair, 4000);
    if (out.ToAuthors.length < 30) throw new Error('Please write at least a sentence or two for the authors.');
    out.Recommendation = f.Recommendation; out.Confidence = f.Confidence;
    out.Score = (sum / CRITERIA.length).toFixed(2); out.State = 'Completed'; out.SubmittedOn = now_();
    set_('Reviews', v.ID, out);
    log_(r.Name, 'Reviewed ' + p.ID);
    return ACTIONS.rvHome(a);
  },

  rvDecline: function (a) {
    var r = reviewer_(a.t), v = own_(r, a.id);
    if (v.State === 'Completed') throw new Error('This review is already submitted.');
    set_('Reviews', v.ID, { State: 'Declined', ToChair: 'Declined: ' + (clean_(a.reason, 500) || 'no reason given') });
    log_(r.Name, 'Declined ' + v.PaperID);
    return ACTIONS.rvHome(a);
  },

  /* ----- chair ----- */

  chHome: function () {
    var s = settings_(), revs = rows_('Reviews'), rvs = rows_('Reviewers'), byId = index_(rvs), need = Number(s.ReviewsPerPaper) || 2;
    var orgs = s.OrganiserEmails.toLowerCase().split(/[\s,;]+/).filter(String);
    var papers = rows_('Papers').map(function (p) {
      var mine = revs.filter(function (v) { return v.PaperID === p.ID; });
      var done = mine.filter(function (v) { return v.State === 'Completed'; });
      var avg = done.length ? done.reduce(function (t, v) { return t + Number(v.Score); }, 0) / done.length : null;
      var recs = done.map(function (v) { return v.Recommendation; });
      var sim = p.Similarity === '' ? null : Number(p.Similarity), flags = [];
      if (sim !== null && sim > Number(s.SimilarityLimit)) flags.push('Similarity ' + sim + '%');
      if (recs.indexOf('Reject') >= 0 && (recs.indexOf('Accept') >= 0 || recs.indexOf('Minor revision') >= 0)) flags.push('Reviewers disagree');
      if (orgs.indexOf(p.Email.toLowerCase()) >= 0) flags.push('Organiser is an author');
      if (!p.FileId) flags.push('No file');
      var o = pick_(p, ['ID', 'Submitted', 'Title', 'Abstract', 'Track', 'Authors', 'Contact', 'Email', 'Phone', 'Affiliation', 'ConflictDomains', 'Similarity', 'Status', 'Note', 'DecidedOn', 'NotifiedOn', 'CameraOn', 'FeePaid']);
      o.hasFile = !!p.FileId; o.hasBlind = !!p.BlindFileId;
      o.need = need; o.live = mine.filter(function (v) { return v.State !== 'Declined'; }).length; o.done = done.length;
      o.avg = avg; o.flags = flags; o.suggest = suggest_(avg, done.length, need, recs, flags, s);
      o.reviews = mine.map(function (v) { var x = pick_(v, TABS.Reviews); x.name = (byId[v.ReviewerID] || {}).Name || 'Removed reviewer'; return x; });
      return o;
    });
    return {
      papers: papers, settings: s, meanings: DEFAULTS.map(function (d) { return [d[0], d[2]]; }), quota: MailApp.getRemainingDailyQuota(),
      waiting: { invite: queue_('invite').length, remind: queue_('remind').length, decide: queue_('decide').length },
      reviewers: rvs.map(function (r) {
        var m = revs.filter(function (v) { return v.ReviewerID === r.ID; }), o = pick_(r, ['ID', 'Name', 'Email', 'Affiliation', 'Tracks', 'Max', 'Active']);
        o.live = m.filter(function (v) { return v.State !== 'Declined'; }).length;
        o.done = m.filter(function (v) { return v.State === 'Completed'; }).length;
        o.link = link_(s, 'p=review&t=' + r.Token);
        return o;
      })
    };
  },

  chFile: function (a) {
    var p = find_('Papers', a.id), id = { camera: p.CameraFileId, blind: p.BlindFileId }[a.kind] || p.FileId;
    return readFile_(id, p.ID + (a.kind ? '-' + a.kind : ''));
  },

  chBlind: function (a) {
    var p = find_('Papers', a.id);
    set_('Papers', p.ID, { BlindFileId: saveFile_(a.file, p.ID + '-blind') });
    return ACTIONS.chHome();
  },

  chAddReviewers: function (a) {
    var have = rows_('Reviewers'), n = tracks_(settings_()).length, added = 0, skipped = [];
    String(a.text || '').split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      var c = line.split(line.indexOf('\t') >= 0 ? '\t' : '|').map(function (x) { return clean_(x, 300); });
      var tr = (c[3] || '').split(/[\s,;]+/).filter(function (t) { return Number(t) >= 1 && Number(t) <= n; });
      if (!c[0] || !email_(c[1])) { skipped.push(line.trim().slice(0, 60) + ' (name or email missing)'); return; }
      if (have.some(function (r) { return r.Email.toLowerCase() === c[1].toLowerCase(); })) { skipped.push(c[1] + ' (already added)'); return; }
      var r = { ID: nextNo_('Reviewers', 'R'), Name: c[0], Email: c[1], Affiliation: c[2] || '', Tracks: tr.join(','), Max: String(Number(c[4]) || 5), Active: 'Yes', Token: token_() };
      add_('Reviewers', r); have.push(r); added++;
    });
    return { added: added, skipped: skipped, home: ACTIONS.chHome() };
  },

  chReviewer: function (a) {
    var r = find_('Reviewers', a.id), v = {};
    if (a.active) v.Active = a.active === 'No' ? 'No' : 'Yes';
    if (a.max) v.Max = String(Math.max(1, Number(a.max) || 5));
    if (a.tracks !== undefined) v.Tracks = clean_(a.tracks, 60);
    set_('Reviewers', r.ID, v);
    return ACTIONS.chHome();
  },

  chAuto: function () {
    var s = settings_(), need = Number(s.ReviewsPerPaper) || 2, tr = tracks_(s), rvs = rows_('Reviewers').filter(function (r) { return r.Active !== 'No'; });
    var revs = rows_('Reviews'), load = {}, made = 0, short = [];
    revs.forEach(function (v) { if (v.State !== 'Declined') load[v.ReviewerID] = (load[v.ReviewerID] || 0) + 1; });
    var jobs = rows_('Papers').filter(function (p) { return !p.DecidedOn && p.Status !== 'Withdrawn'; }).map(function (p) {
      var used = revs.filter(function (v) { return v.PaperID === p.ID; });
      return { p: p, gap: need - used.filter(function (v) { return v.State !== 'Declined'; }).length,
        ok: rvs.filter(function (r) { return !used.some(function (v) { return v.ReviewerID === r.ID; }) && !conflict_(p, r, s); }) };
    });
    // Papers with the fewest possible reviewers choose first.
    jobs.sort(function (x, y) { return x.ok.length - y.ok.length; });
    var newRows = [], no = Number(nextNo_('Reviews', 'V').slice(1));
    for (var round = 0; round < need; round++) jobs.forEach(function (j) {
      if (j.gap <= 0) return;
      var t = String(tr.indexOf(j.p.Track) + 1);
      var c = j.ok.filter(function (r) { return (load[r.ID] || 0) < Number(r.Max); }).sort(function (x, y) {
        return (hasTrack_(y, t) - hasTrack_(x, t)) || ((load[x.ID] || 0) - (load[y.ID] || 0));
      })[0];
      if (!c) return;
      newRows.push({ ID: 'V' + (no++), PaperID: j.p.ID, ReviewerID: c.ID, AssignedOn: now_(), State: 'Assigned' });
      load[c.ID] = (load[c.ID] || 0) + 1; j.gap--; made++;
      j.ok.splice(j.ok.indexOf(c), 1);
      if (j.p.Status === 'Submitted') { set_('Papers', j.p.ID, { Status: 'Under review' }); j.p.Status = 'Under review'; }
    });
    add_('Reviews', newRows);
    jobs.forEach(function (j) { if (j.gap > 0) short.push(j.p.ID); });
    log_('Chair', 'Automatic assignment: ' + made);
    return { made: made, short: short, home: ACTIONS.chHome() };
  },

  chOptions: function (a) {
    var s = settings_(), p = find_('Papers', a.id), t = String(tracks_(s).indexOf(p.Track) + 1), revs = rows_('Reviews');
    return rows_('Reviewers').filter(function (r) {
      return r.Active !== 'No' && !revs.some(function (v) { return v.PaperID === p.ID && v.ReviewerID === r.ID; });
    }).map(function (r) {
      return { id: r.ID, name: r.Name, conflict: conflict_(p, r, s), match: !!hasTrack_(r, t),
        load: revs.filter(function (v) { return v.ReviewerID === r.ID && v.State !== 'Declined'; }).length, max: r.Max };
    }).sort(function (x, y) { return (!!x.conflict - !!y.conflict) || (y.match - x.match) || (x.load - y.load); });
  },

  chAssign: function (a) {
    var p = find_('Papers', a.id), r = find_('Reviewers', a.reviewer), c = conflict_(p, r, settings_());
    if (c) throw new Error('Conflict of interest: ' + c + '.');
    if (p.DecidedOn) throw new Error('This paper already has a decision.');
    if (rows_('Reviews').some(function (v) { return v.PaperID === p.ID && v.ReviewerID === r.ID; })) throw new Error('This reviewer already has the paper or declined it.');
    add_('Reviews', { ID: nextNo_('Reviews', 'V'), PaperID: p.ID, ReviewerID: r.ID, AssignedOn: now_(), State: 'Assigned' });
    if (p.Status === 'Submitted') set_('Papers', p.ID, { Status: 'Under review' });
    log_('Chair', 'Assigned ' + p.ID + ' to ' + r.Name);
    return ACTIONS.chHome();
  },

  chUnassign: function (a) {
    var v = find_('Reviews', a.id);
    if (v.State === 'Completed') throw new Error('This review is complete and cannot be removed.');
    sheet_('Reviews').deleteRow(v._row);
    delete MEMO.rows.Reviews;
    log_('Chair', 'Removed ' + v.ReviewerID + ' from ' + v.PaperID);
    return ACTIONS.chHome();
  },

  chPaper: function (a) {
    var v = {};
    if (a.similarity !== undefined) {
      if (a.similarity !== '' && !(Number(a.similarity) >= 0 && Number(a.similarity) <= 100)) throw new Error('Similarity must be between 0 and 100.');
      v.Similarity = String(a.similarity);
    }
    if (a.fee !== undefined) v.FeePaid = a.fee ? 'Yes' : '';
    if (a.track !== undefined) { if (tracks_(settings_()).indexOf(a.track) < 0) throw new Error('Unknown track.'); v.Track = a.track; }
    set_('Papers', find_('Papers', a.id).ID, v);
    return ACTIONS.chHome();
  },

  chDecide: function (a) {
    if (a.decision !== 'Clear' && DECISIONS.indexOf(a.decision) < 0) throw new Error('Unknown decision.');
    var revs = rows_('Reviews');
    (a.ids || []).forEach(function (id) {
      var p = find_('Papers', id);
      if (a.decision === 'Clear') {
        set_('Papers', id, { Status: revs.some(function (v) { return v.PaperID === id; }) ? 'Under review' : 'Submitted', DecidedOn: '', NotifiedOn: '' });
      } else {
        var v = { Status: a.decision, DecidedOn: now_(), NotifiedOn: p.Status === a.decision ? p.NotifiedOn : '' };
        if (a.note !== undefined) v.Note = clean_(a.note, 3000);
        set_('Papers', id, v);
      }
      log_('Chair', id + ': ' + a.decision);
    });
    return ACTIONS.chHome();
  },

  // Nothing is sent by preview. chSend sends exactly the group that was previewed.
  chPreview: function (a) {
    var s = settings_(), q = queue_(a.kind);
    return { count: q.length, mode: s.EmailMode, quota: MailApp.getRemainingDailyQuota(), testTo: owner_(),
      list: q.map(function (m) { return { to: m.to, about: m.about }; }), sample: q[0] ? { subject: q[0].subject, body: q[0].body.replace(/([#&]t=)[a-f0-9]{8,}/g, '$1(private)') } : null };
  },

  chSend: function (a) {
    var s = settings_(), q = queue_(a.kind), sent = 0, failed = [], left = MailApp.getRemainingDailyQuota();
    if (s.EmailMode === 'Off') throw new Error('Emails are switched off in Settings.');
    if (s.EmailMode !== 'Live') q = q.slice(0, 3); // a test needs only a few samples
    q.forEach(function (m) {
      if (left <= 0) { failed.push(m.to + ' (daily Gmail limit reached)'); return; }
      try { mail_(m.to, m.subject, m.body, s); left--; } catch (err) { failed.push(m.to + ' (' + err.message + ')'); return; }
      sent++;
      if (s.EmailMode === 'Live') m.mark();
    });
    log_('Chair', 'Emails (' + a.kind + ', ' + s.EmailMode + '): ' + sent);
    return { sent: sent, failed: failed, mode: s.EmailMode, home: ACTIONS.chHome() };
  },

  chTabs: function (a) {
    return source_(a.url).getSheets().map(function (x) { return x.getName(); }).filter(function (n) { return a.url || !TABS[n]; });
  },

  chImportPreview: function (a) { var m = mapped_(a); return { map: m.map, total: m.items.length, fresh: m.fresh.length, sample: m.fresh.slice(0, 5).map(function (p) { return pick_(p, ['Title', 'Authors', 'Contact', 'Email', 'Track', 'FileId']); }), noFile: m.fresh.filter(function (p) { return !p.FileId; }).length, noTrack: m.fresh.filter(function (p) { return !p.Track; }).length, guessed: m.fresh.filter(function (p) { return p.guessed; }).length }; },

  chImport: function (a) {
    var m = mapped_(a), s = settings_(), taken = m.fresh.map(function (p) { return p.ID; }), n = Number(nextId_(s).slice(s.IdPrefix.length));
    m.fresh.forEach(function (p) {
      if (!p.ID) { while (taken.indexOf(s.IdPrefix + n) >= 0) n++; p.ID = s.IdPrefix + (n++); }
      p.Status = 'Submitted'; p.Token = token_(); p.Submitted = p.Submitted || now_();
    });
    add_('Papers', m.fresh);
    log_('Chair', 'Imported ' + m.fresh.length + ' papers');
    return { added: m.fresh.length, home: ACTIONS.chHome() };
  },

  chSettings: function (a) {
    var v = a.values || {};
    if (v.EmailMode && ['Off', 'Test', 'Live'].indexOf(v.EmailMode) < 0) throw new Error('Email mode must be Off, Test or Live.');
    DEFAULTS.forEach(function (d) { if (d[0] in v) saveSetting_(d[0], String(v[d[0]]).trim()); });
    return ACTIONS.chHome();
  }
};

/* ---------- rules ---------- */

function suggest_(avg, done, need, recs, flags, s) {
  if (done < need) return '';
  if (flags.some(function (f) { return /^Similarity/.test(f); })) return 'Check similarity';
  if (flags.indexOf('Reviewers disagree') >= 0) return 'Discuss';
  if (avg < Number(s.RejectScore) || recs.every(function (r) { return r === 'Reject'; })) return 'Reject';
  if (avg >= Number(s.AcceptScore) && recs.every(function (r) { return r === 'Accept' || r === 'Minor revision'; })) return 'Accept';
  return 'Revise';
}

/** Returns the reason for a conflict of interest, or ''. */
function conflict_(p, r, s) {
  var pe = p.Email.toLowerCase(), re = r.Email.toLowerCase();
  if (pe === re) return 'the reviewer is the author';
  var nm = norm_(r.Name.replace(/\b(dr|prof|mr|mrs|ms)\b\.?/gi, ''));
  if (nm.length > 5 && (' ' + norm_(p.Authors + ' ; ' + p.Contact) + ' ').indexOf(' ' + nm + ' ') >= 0) return 'the reviewer is listed as an author';
  var dom = re.split('@')[1], marked = (p.ConflictDomains || '').split(/[\s;,]+/).filter(String);
  if (marked.some(function (x) { return dom === x || dom.slice(-x.length - 1) === '.' + x; })) return 'marked by the author';
  if (!yes_(s.BlockSameInstitution)) return '';
  var d = pe.split('@')[1], free = /^(gmail|yahoo|outlook|hotmail|rediffmail|live|icloud|proton|protonmail)\./;
  if (d && d === re.split('@')[1] && !free.test(d)) return 'same institution';
  var x = inst_(p.Affiliation), y = inst_(r.Affiliation);
  var within = function (m, n) { return m.length && m.every(function (w) { return n.indexOf(w) >= 0; }); };
  return within(x, y) || within(y, x) ? 'same institution' : '';
}

/** Distinctive words of an institution: "Dept. of CSE, Kishkinda University" gives ["kishkinda"]. */
function inst_(text) {
  var parts = String(text || '').split(/[,;\n]/), hit = parts.filter(function (x) { return /universit|college|institut|academy|vidya|\b(iit|nit|iiit|iisc|vtu)\b/i.test(x); })[0];
  return norm_(hit || parts[0]).split(' ').filter(function (w) {
    return w.length > 2 && !/^(the|and|for|dept|department|school|faculty|university|college|institute|institution|institutions|engineering|technology|technological|science|sciences|computer|cse|ise|ece|eee|studies|research|management|academy|deemed)$/.test(w);
  });
}

function hasTrack_(r, t) { return r.Tracks.split(',').indexOf(t) >= 0 ? 1 : 0; }

/** Emails waiting to go. Each has mark(), called only after a live send. */
function queue_(kind) {
  var s = settings_(), papers = index_(rows_('Papers')), out = [];
  if (kind === 'invite' || kind === 'remind') {
    var revs = rows_('Reviews').filter(function (v) {
      var p = papers[v.PaperID];
      return v.State === 'Assigned' && p && !p.DecidedOn && (kind === 'invite' ? !v.InvitedOn : !!v.InvitedOn);
    });
    rows_('Reviewers').forEach(function (r) {
      var mine = revs.filter(function (v) { return v.ReviewerID === r.ID; });
      if (!mine.length || r.Active === 'No') return;
      var list = mine.map(function (v) { return '- ' + v.PaperID + ': ' + papers[v.PaperID].Title; }).join('\n');
      out.push({
        to: r.Email, about: r.Name + ', ' + mine.length + (mine.length === 1 ? ' paper' : ' papers'),
        subject: s.ConferenceShort + (kind === 'invite' ? ': papers for your review' : ': reminder, reviews due ' + s.ReviewDeadline),
        body: 'Dear ' + r.Name + ',\n\n' + (kind === 'invite'
          ? 'We would be grateful for your expert review of the following for ' + s.ConferenceName + ':'
          : 'Thank you for agreeing to help with ' + s.ConferenceShort + '. These reviews are still open:') + '\n\n' + list +
          '\n\nPlease complete them by ' + s.ReviewDeadline + '. Your private review page (no password needed):\n' + link_(s, 'p=review&t=' + r.Token) +
          '\n\nIf you know the authors or cannot review a paper, please choose Decline on that page so that we can reassign it quickly. Please keep the papers confidential.' + sign_(s),
        mark: function () { mine.forEach(function (v) { var o = {}; o[kind === 'invite' ? 'InvitedOn' : 'RemindedOn'] = now_(); set_('Reviews', v.ID, o); }); }
      });
    });
  } else if (kind === 'decide') {
    var all = rows_('Reviews');
    Object.keys(papers).forEach(function (id) {
      var p = papers[id];
      if (!p.DecidedOn || p.NotifiedOn || p.Status === 'Withdrawn') return;
      var c = all.filter(function (v) { return v.PaperID === id && v.State === 'Completed'; })
        .map(function (v, i) { return 'Reviewer ' + (i + 1) + ':\n' + v.ToAuthors; }).join('\n\n');
      var lead = {
        'Accepted': 'We are pleased to inform you that your paper has been accepted for presentation at ' + s.ConferenceName + '.\n\nPlease take the reviewers\' comments into account and upload the camera-ready paper by ' + s.CameraReadyDeadline + ', using the link below.',
        'Revision required': 'The reviewers see merit in your paper, and it needs changes before we can accept it. Please reply to this email with a revised paper as soon as you can.',
        'Rejected': 'Thank you for sending us your work. After careful review, we are unable to include this paper in the conference. We hope the comments below help you develop it further.'
      }[p.Status];
      out.push({
        to: p.Email, about: id + ', ' + p.Status, subject: s.ConferenceShort + ': decision on your paper ' + id,
        body: 'Dear ' + p.Contact + ',\n\nPaper ' + id + ': "' + p.Title + '"\n\n' + lead + '\n\nPaper page:\n' + authorLink_(p, s) +
          (p.Note ? '\n\nFrom the chair:\n' + p.Note : '') + (c ? '\n\n' + c : '') + sign_(s),
        mark: function () { set_('Papers', id, { NotifiedOn: now_() }); }
      });
    });
  }
  return out;
}

function authorView_(p) {
  var told = !!p.NotifiedOn, s = settings_(); // authors see a decision only after it has been emailed
  return {
    id: p.ID, title: p.Title, track: p.Track, submitted: p.Submitted, status: told || p.Status === 'Withdrawn' ? p.Status : p.DecidedOn ? 'Under review' : p.Status,
    camera: told && p.Status === 'Accepted', cameraOn: p.CameraOn, deadline: s.CameraReadyDeadline, note: told ? p.Note : '',
    comments: told ? rows_('Reviews').filter(function (v) { return v.PaperID === p.ID && v.State === 'Completed'; }).map(function (v) { return v.ToAuthors; }) : []
  };
}

/* ---------- import from Google Form responses or any sheet ---------- */

function source_(url) {
  if (!url) return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  var m = String(url).match(/[-\w]{25,}/);
  if (!m) throw new Error('That does not look like a Google Sheet link.');
  try { return SpreadsheetApp.openById(m[0]); } catch (e) { throw new Error('I cannot open that sheet. Use the Google account that owns the form.'); }
}

function mapped_(a) {
  var sh = source_(a.url).getSheetByName(a.tab);
  if (!sh) throw new Error('Choose the tab that holds the responses.');
  var v = sh.getDataRange().getDisplayValues(), head = v.shift() || [], used = {}, map = {}, s = settings_(), tr = tracks_(s);
  [['ID', /tracking|paper\s*id/i], ['Submitted', /time\s*stamp|submitted|^date/i], ['Title', /title/i], ['Abstract', /abstract/i], ['Track', /track|theme|domain|area/i],
    ['FileId', /upload|file|manuscript|full.*paper|attach|document/i, /payment|receipt|screenshot|transaction|proof|id card|fee/i],
    ['Email', /correspond.*e-?mail/i], ['Email', /e-?mail/i, /co-?author/i], ['Phone', /phone|mobile|whats|contact\s*(no|num)/i], ['Affiliation', /affiliation|institut|college|university|organi[sz]ation/i],
    ['Contact', /correspond.*(name|author)|presenter|participant|^\s*(full\s*)?name|^\s*author\s*name/i], ['Authors', /author/i]
  ].forEach(function (r) {
    if (map[r[0]] !== undefined) return;
    for (var i = 0; i < head.length; i++) if (!used[i] && r[1].test(head[i]) && !(r[2] && r[2].test(head[i]))) { map[r[0]] = i; used[i] = 1; return; }
  });
  if (map.Title === undefined || map.Email === undefined) throw new Error('I could not find a paper title and an email column in this tab. Columns found: ' + head.join(', '));
  var known = {}, ids = {}, items = [], fresh = [];
  rows_('Papers').forEach(function (p) { known[p.SourceKey] = 1; known[norm_(p.Title) + '|' + p.Email.toLowerCase()] = 1; ids[p.ID] = 1; });
  v.forEach(function (row) {
    var p = {};
    Object.keys(map).forEach(function (k) { p[k] = clean_(row[map[k]], 5000); });
    if (!p.Title) return;
    items.push(p);
    var file = String(p.FileId || '').match(/[-\w]{25,}/); p.FileId = file ? file[0] : '';
    p.Contact = p.Contact || p.Authors || 'Author'; p.Authors = p.Authors || p.Contact;
    if (/^(na|n\/a|nil|none|no|-+)$/i.test(p.Authors)) p.Authors = p.Contact;
    if (norm_(p.Authors).indexOf(norm_(p.Contact)) < 0) p.Authors = p.Contact + ', ' + p.Authors; // forms often ask only for co-authors
    p.Affiliation = p.Affiliation || ''; p.Abstract = p.Abstract || '';
    var t = norm_(p.Track), n = String(p.Track || '').match(/^\s*(?:track\s*)?(\d+)/i);
    p.Track = tr.filter(function (x) { return t && (norm_(x) === t || norm_(x).indexOf(t) >= 0 || t.indexOf(norm_(x)) >= 0); })[0] || (n && tr[n[1] - 1]) || '';
    if (!p.Track) { p.Track = guessTrack_(p.Title + ' ' + p.Abstract, tr); p.guessed = !!p.Track; }
    var k1 = norm_(p.Title) + '|' + p.Email.toLowerCase();
    p.SourceKey = 'import:' + k1;
    if (known[k1] || known[p.SourceKey]) return;
    if (p.ID && ids[p.ID]) p.ID = '';
    if (p.ID) ids[p.ID] = 1;
    known[k1] = 1; fresh.push(p);
  });
  var names = {};
  Object.keys(map).forEach(function (k) { names[k] = head[map[k]]; });
  return { map: names, items: items, fresh: fresh };
}

/** Suggests a track from words in the title. The first track listed here with the most matches wins. */
var HINTS = [
  [/ethic|explainab|\bxai\b|cyber|security|secure|attack|malware|phish|intrusion|privacy|fraud|deepfake|cryptograph|encrypt|blockchain|governance/gi, /ethic|security/i],
  [/quantum|qubit|\bqml\b/gi, /quantum/i],
  [/reinforcement|robot|drone|\buav\b|autonomous vehicle/gi, /reinforcement|robot/i],
  [/\biot\b|internet of things|edge|sensor|wsn|lora|embedded|energy[- ]aware|energy[- ]efficien|wireless/gi, /edge|iot/i],
  [/health|medical|disease|clinical|patient|cancer|tumou?r|diabet|agricultur|crop|farm|soil|plant|irrigation|smart (city|cities|grid|traffic)|traffic|infrastructure/gi, /health|agricultur/i],
  [/\bllms?\b|language model|\bgpt|multi-?agent|chatbot|generative|\brag\b|transformer/gi, /language model|multi-agent/i],
  [/agentic|\bagents?\b|planning|decision[- ]making/gi, /agentic/i],
  [/vision|image|video|face|facial|object detection|\bnlp\b|natural language|text|sentiment|speech|translation|ocr|gesture|sign language/gi, /vision/i],
  [/machine learning|deep learning|neural|\bcnn\b|\blstm\b|classif|predict|forecast|cluster|regression|optimi[sz]ation|feature selection/gi, /machine learning/i]
];
function guessTrack_(text, tr) {
  var best = 0, pick = '';
  HINTS.forEach(function (h) {
    var n = (String(text).match(h[0]) || []).length, t = tr.filter(function (x) { return h[1].test(x) && !(/^quantum/i.test(x) && !/quantum/.test(h[1].source)); })[0];
    if (n > best && t) { best = n; pick = t; }
  });
  return pick;
}

/* ---------- files ---------- */

function saveFile_(f, name) {
  if (!f || !f.b64) throw new Error('Please choose a file.');
  var ext = (String(f.name).match(/\.(pdf|docx?)$/i) || [])[1];
  if (!ext) throw new Error('Please upload a PDF, DOC or DOCX file.');
  if (f.b64.length * 0.75 > MAX_MB * 1048576) throw new Error('The file is larger than ' + MAX_MB + ' MB.');
  var folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(f.b64), mime_(ext), name + '.' + ext.toLowerCase())).getId();
}

function readFile_(id, name) {
  if (!id) throw new Error('No file is attached to this paper.');
  var f;
  try { f = DriveApp.getFileById(id); } catch (e) { throw new Error('The file cannot be opened. It may belong to another Google account.'); }
  if (f.getSize() > 25 * 1048576) throw new Error('The file is too large to open here. Please ask the chair for it.');
  var b = f.getBlob(), ext = (f.getName().match(/\.(\w{2,5})$/) || [0, 'pdf'])[1];
  return { name: name + '.' + ext, mime: b.getContentType(), b64: Utilities.base64Encode(b.getBytes()) }; // the original file name could reveal the author
}

function mime_(ext) {
  return { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }[ext.toLowerCase()];
}

/* ---------- email ---------- */

function mail_(to, subject, body, s) {
  if (s.EmailMode === 'Off') return;
  if (s.EmailMode !== 'Live') { body = '[Test email. In Live mode this goes to ' + to + ']\n\n' + body; subject = '[TEST] ' + subject; to = owner_(); }
  var m = { to: to, subject: subject, body: body, name: s.ConferenceShort };
  if (s.ReplyTo) m.replyTo = s.ReplyTo;
  MailApp.sendEmail(m);
}

function owner_() { return Session.getEffectiveUser().getEmail(); }
function sign_(s) { return '\n\nWith regards,\nOrganising Committee, ' + s.ConferenceShort + '\nDepartment of Computer Science and Engineering\nKishkinda University, Ballari'; }
function authorLink_(p, s) { return link_(s, 'p=status&id=' + encodeURIComponent(p.ID) + '&t=' + p.Token); }
function link_(s, part) { return s.SiteUrl + '#' + part; } // after "#", so the private key is never sent to GitHub's servers

/* ---------- sheet helpers: every cell is stored and read as text ---------- */

var MEMO = { sheets: {}, rows: {} }; // kept for one request only, so the sheet is not reopened for every cell

function sheet_(name) {
  if (MEMO.sheets[name]) return MEMO.sheets[name];
  if (!MEMO.book) {
    var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    MEMO.book = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  }
  var sh = MEMO.sheets[name] = MEMO.book.getSheetByName(name);
  if (!sh) throw new Error('The system is not set up yet. In the sheet, choose Conference > Set up.');
  return sh;
}
function rows_(name) {
  if (!MEMO.rows[name]) MEMO.rows[name] = read_(name);
  return MEMO.rows[name].map(function (r) { var c = {}; for (var k in r) c[k] = r[k]; return c; });
}
function read_(name) {
  var v = sheet_(name).getDataRange().getDisplayValues(), h = v.shift();
  return v.map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (k, j) { o[k] = String(r[j]).replace(/^'(?=[=+\-@])/, ''); });
    return o;
  }).filter(function (o) { return o[h[0]] !== ''; });
}
function safe_(x) { x = x === undefined || x === null ? '' : String(x); return /^[=+\-@]/.test(x) ? "'" + x : x; } // a submitted "=..." must never run as a formula
function add_(name, o) {
  var list = [].concat(o);
  if (!list.length) return;
  delete MEMO.rows[name];
  var sh = sheet_(name), h = TABS[name], n = sh.getLastRow() + 1, extra = n + list.length - 1 - sh.getMaxRows();
  if (extra > 0) sh.insertRowsAfter(sh.getMaxRows(), extra + 50);
  sh.getRange(n, 1, list.length, h.length).setNumberFormat('@').setValues(list.map(function (x) { return h.map(function (k) { return safe_(x[k]); }); }));
}
function set_(name, id, o) {
  var r = find_(name, id), sh = sheet_(name);
  var kept = MEMO.rows[name].filter(function (x) { return x._row === r._row; })[0];
  Object.keys(o).forEach(function (k) {
    var v = o[k] === undefined || o[k] === null ? '' : String(o[k]);
    if (kept[k] === v) return;
    sh.getRange(r._row, TABS[name].indexOf(k) + 1).setValue(safe_(v));
    kept[k] = v;
  });
}
function find_(name, id) {
  var r = rows_(name).filter(function (x) { return x.ID === id; })[0];
  if (!r) throw new Error('Not found: ' + id);
  return r;
}
function own_(r, id) { var v = find_('Reviews', id); if (v.ReviewerID !== r.ID) throw new Error('This paper is not assigned to you.'); return v; }
function settings_() { var o = {}; rows_('Settings').forEach(function (r) { o[r.Key] = r.Value; }); return o; }
function saveSetting_(k, v) {
  var r = rows_('Settings').filter(function (x) { return x.Key === k; })[0];
  if (r && r.Value === v) return;
  if (r) sheet_('Settings').getRange(r._row, 2).setValue(safe_(v)); else add_('Settings', { Key: k, Value: v });
  delete MEMO.rows.Settings;
}
function log_(who, what) { add_('Log', { When: now_(), Who: who, What: what }); }
function index_(list) { var o = {}; list.forEach(function (x) { o[x.ID] = x; }); return o; }
function pick_(o, keys) { var r = {}; keys.forEach(function (k) { r[k] = o[k]; }); return r; }
function tracks_(s) { return s.Tracks.split('\n').map(function (x) { return x.trim(); }).filter(String); }
function yes_(x) { return /^y/i.test(x || ''); }
function clean_(x, n) { return String(x === undefined || x === null ? '' : x).trim().slice(0, n || 500); }
function norm_(x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function email_(x) { return /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(x || ''); }
function now_() { return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'dd MMM yyyy, HH:mm'); }
function token_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
function nextNo_(tab, prefix) { return prefix + (rows_(tab).reduce(function (m, r) { return Math.max(m, Number(r.ID.replace(/\D/g, '')) || 0); }, 0) + 1); }
function nextId_(s) {
  var n = rows_('Papers').reduce(function (m, p) { return p.ID.indexOf(s.IdPrefix) === 0 ? Math.max(m, Number(p.ID.slice(s.IdPrefix.length)) || 0) : m; }, Number(s.FirstNumber) - 1);
  return s.IdPrefix + (n + 1);
}
function throttle_() {
  var c = CacheService.getScriptCache(), n = Number(c.get('submits') || 0);
  if (n >= 60) throw new Error('Many papers are arriving right now. Please try again in an hour.');
  c.put('submits', String(n + 1), 3600);
}
