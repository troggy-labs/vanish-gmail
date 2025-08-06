/***********
 * VANISH  *
 * Daily AI-written Gmail digest with priorities, action links,
 * calendar events, and footnote links back to each thread.
 ***********/

const APP_NAME     = 'Vanish';
const SEARCH_QUERY = 'is:unread older_than:1d -label:newsletters';   // tweak to taste

/*********************************
 * LLM helper – returns an object
 *   { summaries:[{idx,text}],
 *     actions:[{idx,text,priority,url}],
 *     events :[{idx,text}] }
 *********************************/
function analyseThreadsWithLLM(items) {
  const key = PropertiesService.getScriptProperties().getProperty('OPENAI_KEY');
  if (!key) throw new Error('Missing OPENAI_KEY - set a script property named OPENAI_KEY');

  const today = Utilities.formatDate(new Date(),
                                     Session.getScriptTimeZone(),
                                     'yyyy-MM-dd');

  const prompt = [
    { role: 'system', content:
`You are an executive assistant drafting a daily digest.
• Today is ${today}.
• Anything dated before today is PAST, never call it "upcoming".
Return ONLY valid JSON with keys:
  summaries:[{idx,text}],
  actions  :[{idx,text,priority,url}],
  events   :[{idx,text}].` },
    { role: 'user',   content:
items.map((m,i)=>`Email ${i+1}
From: ${m.from}
Subject: ${m.subject}
Snippet: ${m.snippet}`).join('\n\n') }
  ];

  const http = UrlFetchApp.fetch('https://api.openai.com/v1/chat/completions', {
    method : 'POST',
    headers: { Authorization: 'Bearer ' + key },
    contentType: 'application/json',
    muteHttpExceptions: true,
    payload: JSON.stringify({
      model           : 'gpt-4o-mini',   // or gpt-4o
      messages        : prompt,
      temperature     : 0.3,
      max_tokens      : 2000,
      response_format : { type: 'json_object' }  // ask for strict JSON
    })
  });

  const api = JSON.parse(http.getContentText());
  let raw   = api.choices?.[0]?.message?.content || '{}';

  try {
    return JSON.parse(raw);
  } catch (err) {
    GmailApp.sendEmail(Session.getActiveUser().getEmail(),
      `${APP_NAME} digest – JSON error`,
      'Could not parse LLM JSON. Raw output below.\n\n' + raw);
    throw new Error('LLM JSON malformed: ' + err);
  }
}

/********************
 * Draft constructor
 ********************/
function createDigest() {
  const threads = GmailApp.search(SEARCH_QUERY, 0, 30);
  if (!threads.length) return;

  const items = threads.map(t => {
    const m = t.getMessages()[0];
    return {
      from   : m.getFrom().replace(/<.*?>/g,''),
      subject: m.getSubject(),
      snippet: m.getPlainBody().slice(0, 500),
      link   : t.getPermalink()
    };
  });

  const dg = analyseThreadsWithLLM(items);

  const tag  = n => `[${n}]`;
  const make = arr => arr.map(o => {
    const txt = o.url ? `<a href="${o.url}">${o.text}</a>` : o.text;
    return `• ${txt} ${tag(o.idx)}`;
  }).join('\n');

  const must  = dg.actions.filter(a => a.priority === 'high');
  const could = dg.actions.filter(a => a.priority !== 'high');

  const plain = [
    '*Summaries*\n'             + make(dg.summaries),
    must.length   ? '\n*Should do*\n'           + make(must)    : '',
    could.length  ? '\n*Optional*\n'            + make(could)   : '',
    dg.events.length ? '\n*Calendar Events*\n'  + make(dg.events) : ''
  ].join('\n');

  const html = plain
    .replace(/\n\*/g, '<br><br>')
    .replace(/\n•/g, '<br>•')
    .replace(/\[([0-9]+)\]/g,
      (_, n) => `<sup><a href="${items[n - 1].link}">[${n}]</a></sup>`);

  // ✉️  send the email instead of saving a draft
  GmailApp.sendEmail(
    Session.getActiveUser().getEmail(),
    `${APP_NAME} · AI Daily Digest`,
    plain,
    { htmlBody: html }
  );

  // threads.forEach(t => t.moveToArchive());   // optional clean-up
}

/*********************************
 * Add-on UI + install trigger
 *********************************/
function buildHomepage() {
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle(APP_NAME))
    .addSection(
      CardService.newCardSection()
        .addWidget(CardService.newTextParagraph()
          .setText('Click “Run digest now” or wait for tomorrow’s auto-roll-up.'))
        .addWidget(CardService.newTextButton()
          .setText('Run digest now')
          .setOnClickAction(CardService.newAction().setFunctionName('createDigest')))
    )
    .build();
}

function onInstall(e) {
  // Per-user 6 AM local trigger
  ScriptApp.newTrigger('createDigest')
           .timeBased()
           .atHour(6)
           .everyDays(1)
           .create();
  return buildHomepage(e);
}
