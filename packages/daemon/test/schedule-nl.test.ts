import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractScheduleMessage,
  resolveScheduleFromText,
} from "../dist/schedule/resolve-nl.js";
import { zonedParts } from "../dist/schedule/cron-next.js";

const TZ = "Asia/Shanghai";
/** Fixed reference: 2026-10-09 14:00 Asia/Shanghai (UTC+8) = 06:00Z — Friday */
const REF = new Date("2026-10-09T06:00:00.000Z");

function at(text: string, timeZone = TZ) {
  return resolveScheduleFromText({ text, referenceNow: REF, timeZone });
}

test("V-CRON-NL: compound — meeting at 3pm, remind ahead half an hour → 14:30", () => {
  const ref = new Date("2026-12-15T02:00:00.000Z"); // 10:00 Asia/Shanghai
  const r = resolveScheduleFromText({
    text: "I have a meeting at 3 pm today, can you remind me ahead half an hour?",
    referenceNow: ref,
    timeZone: TZ,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.match(r.resolvedLocal, /14:30/);
  assert.doesNotMatch(r.resolvedLocal, /15:00/);
  assert.match(r.payload.message ?? "", /meeting at 3 pm today/i);
});

test("V-CRON-NL: compound — meeting at 3pm, remind at 14:30 uses reminder clock + event body", () => {
  const ref = new Date("2026-12-15T02:00:00.000Z"); // 10:00 Asia/Shanghai
  const r = resolveScheduleFromText({
    text: "I have a meeting at 3 pm today, can you remind me at 14:30",
    referenceNow: ref,
    timeZone: TZ,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.spec.kind, "at");
  assert.match(r.resolvedLocal, /14:30/);
  assert.doesNotMatch(r.resolvedLocal, /15:00/);
  assert.match(r.payload.message ?? "", /meeting at 3/i);
  assert.doesNotMatch(r.payload.message ?? "", /, can you remind me$/);
});

/** Shared ref: 10:00 local on 2026-12-15 — event later same day. */
const COMPOUND_REF = new Date("2026-12-15T02:00:00.000Z");

function compoundAt(text: string, locale?: string) {
  return resolveScheduleFromText({
    text,
    referenceNow: COMPOUND_REF,
    timeZone: TZ,
    ...(locale ? { locale } : {}),
  });
}

test("V-CRON-NL: compound corpus — event clock + reminder rule (EN)", () => {
  const cases: Array<{ text: string; localMatch: RegExp; notMatch?: RegExp; msg?: RegExp }> =
    [
      {
        text: "I have a meeting at 3 pm today, can you remind me ahead half an hour?",
        localMatch: /14:30/,
        notMatch: /15:00/,
        msg: /meeting at 3 pm today/i,
      },
      {
        text: "I have a meeting at 3 pm today, can you remind me at 14:30",
        localMatch: /14:30/,
        notMatch: /15:00/,
      },
      {
        text: "I have a meeting tomorrow at 10am, remind me 30 minutes before",
        localMatch: /2026-12-16 09:30/,
      },
      {
        text: "I have a meeting tomorrow at 10am, remind me an hour before",
        localMatch: /2026-12-16 09:00/,
      },
      {
        text: "Dentist at 4pm tomorrow, could you remind me 15 minutes early?",
        localMatch: /2026-12-16 15:45/,
      },
      {
        text: "Team sync at 3 pm today, remind me half an hour early",
        localMatch: /14:30/,
      },
    ];
  for (const { text, localMatch, notMatch, msg } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.equal(r.spec.kind, "at", text);
    assert.match(r.resolvedLocal, localMatch, text);
    if (notMatch) assert.doesNotMatch(r.resolvedLocal, notMatch, text);
    if (msg) assert.match(r.payload.message ?? "", msg, text);
  }
});

test("V-CRON-NL: compound corpus — event clock + reminder rule (ZH)", () => {
  const cases: Array<{ text: string; localMatch: RegExp; msg?: RegExp }> = [
    {
      text: "我今天下午3点有个会议，请提前半小时提醒我",
      localMatch: /2026-12-15 14:30/,
      msg: /会议/,
    },
    {
      text: "我今天下午3点开会，提醒我2点30",
      localMatch: /2026-12-15 14:30/,
      msg: /开会/,
    },
    {
      text: "今天下午3点有个会，提前15分钟提醒我",
      localMatch: /2026-12-15 14:45/,
    },
    {
      text: "明天上午10点面试，提前1个小时提醒我",
      localMatch: /2026-12-16 09:00/,
    },
    {
      text: "后天晚上8点聚餐，提前30分钟提醒我",
      localMatch: /2026-12-17 19:30/,
    },
  ];
  for (const { text, localMatch, msg } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.match(r.resolvedLocal, localMatch, text);
    if (msg) assert.match(r.payload.message ?? "", msg, text);
  }
});

test("V-CRON-NL: compound — lead half hour must not become referenceNow + 30m", () => {
  const r = compoundAt(
    "I have a meeting at 3 pm today, can you remind me ahead half an hour?",
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  const when = new Date(r.spec.whenInstant!);
  assert.notEqual(
    when.getTime(),
    COMPOUND_REF.getTime() + 30 * 60_000,
    "must anchor to event−lead, not now+duration",
  );
});

test("V-CRON-NL: compound — past advance notice asks (fail closed)", () => {
  const ref = new Date("2026-12-15T07:00:00.000Z"); // 15:00 Shanghai
  const r = resolveScheduleFromText({
    text: "Meeting at 3 pm today, remind me an hour before",
    referenceNow: ref,
    timeZone: TZ,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "missing_time");
});

test("V-CRON-NL: remind-first explicit clock — use proposal, do not bare-ask", () => {
  const cases = [
    {
      text: "Remind me at 3 pm and I have a meeting",
      when: /15:00/,
      msg: /I have a meeting/i,
    },
    {
      text: "Remind me at 3 pm, I have a meeting",
      when: /15:00/,
      msg: /I have a meeting/i,
    },
    {
      text: "Can you remind me at 3 pm? I have a meeting",
      when: /15:00/,
      msg: /meeting/i,
    },
    {
      text: "提醒我下午3点，我有个会",
      when: /15:00/,
      msg: /会/,
    },
  ];
  for (const { text, when, msg } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.match(r.resolvedLocal, when, text);
    assert.match(r.payload.message ?? "", msg, text);
    assert.doesNotMatch(r.payload.message ?? "", /^and\s/i, text);
  }
});

test("V-CRON-NL: compound — bare remind asks (never fire at event clock)", () => {
  const cases = [
    "I have a meeting at 3 pm today, can you remind me?",
    "I have a meeting at 3 pm today can you remind me",
    "我今天下午3点有个会议，请提醒我",
    "我今天下午3点有个会议，提醒我",
  ];
  for (const text of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, false, `${text} → ${JSON.stringify(r)}`);
    if (r.ok) continue;
    assert.equal(r.reason, "ambiguous", text);
    assert.ok(r.candidates && r.candidates.length >= 2, text);
    assert.match(r.detail ?? "", /lead|提前|分钟|minutes before/i, text);
    const ten = r.candidates!.find((c) => /10\s*minutes|提前10分钟/.test(c));
    assert.ok(ten, `${text} should offer 10-minute option`);
    const picked = resolveScheduleFromText({
      text: ten!,
      referenceNow: COMPOUND_REF,
      timeZone: TZ,
    });
    assert.equal(picked.ok, true, ten);
    if (picked.ok) {
      assert.match(picked.resolvedLocal, /14:50/);
      assert.doesNotMatch(picked.resolvedLocal, /15:00/);
    }
  }
});

test("V-CRON-NL: paraphrase corpus → same whenInstant (EN)", () => {
  const variants = [
    "Remind me tomorrow at 8:00 to take out trash",
    "please remind me tomorrow at 8am to take out trash",
    "Could you remind me tomorrow at 08:00 to take out trash?",
  ];
  const instants = variants.map((v) => {
    const r = at(v);
    assert.equal(r.ok, true, v);
    if (!r.ok) throw new Error("unreachable");
    assert.equal(r.spec.kind, "at");
    return r.spec.whenInstant;
  });
  assert.equal(instants[0], instants[1]);
  assert.equal(instants[1], instants[2]);
  const r = at(variants[0]!);
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = zonedParts(new Date(r.spec.whenInstant!), TZ);
  assert.equal(p.year, 2026);
  assert.equal(p.month, 10);
  assert.equal(p.day, 10);
  assert.equal(p.hour, 8);
  assert.equal(p.minute, 0);
});

test("V-CRON-NL: paraphrase corpus → same whenInstant (ZH)", () => {
  const variants = [
    "提醒我明天早上八点倒垃圾",
    "请提醒我明天早上8点倒垃圾",
    "帮我提醒一下明天早上八点倒垃圾",
  ];
  const instants = variants.map((v) => {
    const r = at(v);
    assert.equal(r.ok, true, `${v} → ${JSON.stringify(r)}`);
    if (!r.ok) throw new Error("unreachable");
    return r.spec.whenInstant;
  });
  assert.equal(instants[0], instants[1]);
  assert.equal(instants[1], instants[2]);
  const en = at("Remind me tomorrow at 8:00 to take out trash");
  assert.ok(en.ok);
  if (!en.ok) return;
  assert.equal(instants[0], en.spec.whenInstant);
});

test("V-CRON-NL: in N minutes is relative to referenceNow only", () => {
  const a = at("Remind me in 20 minutes to check the oven");
  const b = at("remind me in 20 mins to check the oven");
  assert.ok(a.ok && b.ok);
  if (!a.ok || !b.ok) return;
  assert.equal(a.spec.whenInstant, b.spec.whenInstant);
  const when = new Date(a.spec.whenInstant!);
  assert.equal(when.getTime(), REF.getTime() + 20 * 60_000);
});

test("V-CRON-NL: multi-locale duration offsets (sec/min/hr + articles)", () => {
  const cases: Array<{ text: string; ms: number }> = [
    { text: "in a minute", ms: 60_000 },
    { text: "after 2 hours ping me", ms: 2 * 3_600_000 },
    { text: "Remind me in 30 seconds", ms: 30_000 },
    { text: "in half a minute", ms: 30_000 },
    { text: "过半分钟给我回复一条消息", ms: 30_000 },
    { text: "半小时后提醒我", ms: 30 * 60_000 },
    { text: "一分钟后", ms: 60_000 },
    { text: "两小时后叫我", ms: 2 * 3_600_000 },
    { text: "in einer Minute", ms: 60_000 },
    { text: "nach 2 Stunden", ms: 2 * 3_600_000 },
    { text: "dans une heure", ms: 3_600_000 },
    { text: "dans 2 minutes", ms: 2 * 60_000 },
    { text: "tra un'ora", ms: 3_600_000 },
    { text: "tra 2 minuti", ms: 2 * 60_000 },
    { text: "5分後", ms: 5 * 60_000 },
    { text: "2시간 후", ms: 2 * 3_600_000 },
  ];
  for (const { text, ms } of cases) {
    const r = at(text);
    assert.ok(r.ok, text);
    if (!r.ok) continue;
    assert.equal(r.spec.kind, "at", text);
    assert.equal(
      new Date(r.spec.whenInstant!).getTime(),
      REF.getTime() + ms,
      text,
    );
  }
});

test("V-CRON-NL: fuzzy before/by/around/after+clock → ambiguous + resolvable candidates", () => {
  const afternoon = REF; // 14:00 local Friday — 9am is tomorrow
  const cases = [
    "Remind me before 9 am",
    "Remind me by 9am to leave",
    "Remind me around 9 am",
    "Remind me after 9am",
    "9点前提醒我",
    "9点左右叫我",
    "vor 9 Uhr erinnern",
    "avant 9h",
  ];
  for (const text of cases) {
    const r = resolveScheduleFromText({
      text,
      referenceNow: afternoon,
      timeZone: TZ,
    });
    assert.equal(r.ok, false, text);
    if (r.ok) continue;
    assert.equal(r.reason, "ambiguous", text);
    assert.ok(r.candidates && r.candidates.length >= 2, text);
    for (const c of r.candidates!) {
      const picked = resolveScheduleFromText({
        text: c,
        referenceNow: afternoon,
        timeZone: TZ,
      });
      assert.ok(picked.ok, `${text} candidate ${c}`);
    }
  }

  // Exact "at 9am" still resolves (not fuzzy).
  const exact = at("Remind me at 9 am");
  assert.ok(exact.ok);

  // Duration "after 2 hours" must NOT become fuzzy-after.
  const dur = at("Remind me after 2 hours");
  assert.ok(dur.ok);
  if (dur.ok) {
    assert.equal(
      new Date(dur.spec.whenInstant!).getTime(),
      REF.getTime() + 2 * 3_600_000,
    );
  }
});

test("V-CRON-NL: between 9 and 10 → ambiguous range candidates", () => {
  const r = at("Remind me between 9am and 10am");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.reason, "ambiguous");
    assert.ok(r.candidates && r.candidates.length >= 2);
  }
});

test("V-CRON-NL: DE vor / FR avant need nearby clock; bare Nh needs soft cue", () => {
  // Past relative must not become fuzzy-before.
  const pastDe = at("vor drei Tagen erinnern");
  assert.equal(pastDe.ok, false);
  if (!pastDe.ok) assert.notEqual(pastDe.reason, "ambiguous");

  // Clock-adjacent DE/FR still fuzzy-ask.
  for (const text of ["vor 9 Uhr erinnern", "avant 9h"]) {
    const r = at(text);
    assert.equal(r.ok, false, text);
    if (!r.ok) {
      assert.equal(r.reason, "ambiguous", text);
      assert.ok(r.candidates && r.candidates.length >= 2, text);
    }
  }

  // Bare FR "9h" without soft cue must not invent a clock resolve.
  const bareFr = at("Rappelle-moi 9h");
  assert.equal(bareFr.ok, false);
  if (!bareFr.ok) {
    assert.ok(
      bareFr.reason === "missing_time" || bareFr.reason === "not_schedule",
      bareFr.reason,
    );
  }
});

test("V-CRON-NL: in N days needs a clock; with clock resolves", () => {
  const bare = at("Remind me in 2 days");
  assert.equal(bare.ok, false);
  if (!bare.ok) assert.equal(bare.reason, "missing_time");

  const typo = at("Remind me in 2 dyas at 9am");
  assert.ok(typo.ok, "dyas typo");
  if (typo.ok) {
    const p = zonedParts(new Date(typo.spec.whenInstant!), TZ);
    assert.equal(p.day, 11); // REF Fri 10-09 + 2 days = Sun 10-11
    assert.equal(p.hour, 9);
  }

  const zh = at("2天后上午九点提醒我");
  assert.ok(zh.ok);
  if (zh.ok) {
    const p = zonedParts(new Date(zh.spec.whenInstant!), TZ);
    assert.equal(p.day, 11);
    assert.equal(p.hour, 9);
  }
});

test("V-CRON-NL: missing time asks — does not guess", () => {
  const r = at("Remind me to call mom");
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.reason, "missing_time");
});

test("V-CRON-NL: clock-less recurring / weekday asks — never invent 08:00/09:00", () => {
  for (const text of [
    "Remind me every day to drink water",
    "每天提醒我喝水",
    "Remind me every weekday to stand up",
    "Remind me every Monday to review inbox",
    "Remind me next Monday to review inbox",
  ]) {
    const r = at(text);
    assert.equal(r.ok, false, text);
    if (r.ok) continue;
    assert.equal(r.reason, "missing_time", text);
  }
});

test("V-CRON-NL: every weekday cron with explicit clock", () => {
  const r = at("Remind me every weekday at 9:00 to stand up");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.spec.kind, "cron");
  assert.equal(r.spec.cronExpr, "0 9 * * 1-5");
});

test("V-CRON-NL: 每天早上 period-of-day is user WHEN (not silent invent)", () => {
  const r = resolveScheduleFromText({
    text: "每天早上提醒我喝水",
    referenceNow: REF,
    timeZone: TZ,
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.spec.kind, "cron");
  assert.equal(r.spec.cronExpr, "0 8 * * *");
});

test("V-CRON-2: next Monday / 下周一 same weekday under fixed ref", () => {
  // REF = Fri 2026-10-09 → next Monday = 2026-10-12
  const en = at("Remind me next Monday at 9:00 to review inbox");
  const zh = at("提醒我下周一早上九点看邮件");
  assert.ok(en.ok && zh.ok);
  if (!en.ok || !zh.ok) return;
  assert.equal(en.spec.kind, "at");
  assert.equal(zh.spec.kind, "at");
  const pe = zonedParts(new Date(en.spec.whenInstant!), TZ);
  const pz = zonedParts(new Date(zh.spec.whenInstant!), TZ);
  assert.equal(pe.year, 2026);
  assert.equal(pe.month, 10);
  assert.equal(pe.day, 12);
  assert.equal(pe.hour, 9);
  assert.equal(pz.day, 12);
  assert.equal(pz.hour, 9);
});

test("V-CRON-NL: this Friday vs next Friday", () => {
  // REF = Friday 2026-10-09 14:00 local — this Friday 20:00 is still ahead
  const thisFri = at("Remind me this Friday at 8pm to movie night");
  assert.ok(thisFri.ok);
  if (!thisFri.ok) return;
  const p = zonedParts(new Date(thisFri.spec.whenInstant!), TZ);
  assert.equal(p.day, 9);
  assert.equal(p.hour, 20);

  // this Friday 9am already past → ask
  const past = at("Remind me this Friday at 9am to stretch");
  assert.equal(past.ok, false);
  if (!past.ok) assert.equal(past.reason, "missing_time");

  // next Friday = +7 from today (strictly next week)
  const nextFri = at("Remind me next Friday at 9am to stretch");
  assert.ok(nextFri.ok);
  if (!nextFri.ok) return;
  const pn = zonedParts(new Date(nextFri.spec.whenInstant!), TZ);
  assert.equal(pn.day, 16);
  assert.equal(pn.hour, 9);
});

test("V-CRON-NL: in N hours relative", () => {
  const r = at("Remind me in 2 hours to stretch");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(new Date(r.spec.whenInstant!).getTime(), REF.getTime() + 2 * 3600_000);
});

test("V-CRON-NL: in N days with clock", () => {
  const r = at("Remind me in 3 days at 10:00 to follow up");
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = zonedParts(new Date(r.spec.whenInstant!), TZ);
  assert.equal(p.day, 12);
  assert.equal(p.hour, 10);
});

test("V-CRON-NL: in N days without clock asks", () => {
  const r = at("Remind me in 3 days to follow up");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "missing_time");
});

test("V-CRON-NL: 八点半 half-hour", () => {
  const r = at("提醒我明天早上八点半倒垃圾");
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = zonedParts(new Date(r.spec.whenInstant!), TZ);
  assert.equal(p.hour, 8);
  assert.equal(p.minute, 30);
});

test("V-CRON-NL: noon / midnight", () => {
  const noon = at("Remind me tomorrow at noon to eat");
  assert.ok(noon.ok);
  if (!noon.ok) return;
  assert.equal(zonedParts(new Date(noon.spec.whenInstant!), TZ).hour, 12);

  const mid = at("Remind me tomorrow at midnight to log");
  assert.ok(mid.ok);
  if (!mid.ok) return;
  assert.equal(zonedParts(new Date(mid.spec.whenInstant!), TZ).hour, 0);
});

test("V-CRON-NL: account TZ changes wall clock (same utterance)", () => {
  // REF = 2026-10-09T06:00Z → Shanghai 14:00; LA 2026-10-08 23:00
  const sh = at("Remind me tomorrow at 9:00 to call", "Asia/Shanghai");
  const la = at("Remind me tomorrow at 9:00 to call", "America/Los_Angeles");
  assert.ok(sh.ok && la.ok);
  if (!sh.ok || !la.ok) return;
  assert.notEqual(sh.spec.whenInstant, la.spec.whenInstant);
  assert.match(sh.resolvedLocal, /Asia\/Shanghai/);
  assert.match(la.resolvedLocal, /America\/Los_Angeles/);
});

test("V-CRON-NL EN: quarter past / half past / quarter to", () => {
  const qp = at("Remind me tomorrow at quarter past 3pm to stretch");
  assert.ok(qp.ok);
  if (!qp.ok) return;
  const p = zonedParts(new Date(qp.spec.whenInstant!), TZ);
  assert.equal(p.hour, 15);
  assert.equal(p.minute, 15);

  const hp = at("Remind me tomorrow at half past 8am to stretch");
  assert.ok(hp.ok);
  if (!hp.ok) return;
  assert.equal(zonedParts(new Date(hp.spec.whenInstant!), TZ).minute, 30);

  const qt = at("Remind me tomorrow at quarter to 4pm to stretch");
  assert.ok(qt.ok);
  if (!qt.ok) return;
  const pq = zonedParts(new Date(qt.spec.whenInstant!), TZ);
  assert.equal(pq.hour, 15);
  assert.equal(pq.minute, 45);
});

test("V-CRON-NL ZH: 一刻 / 差一刻", () => {
  const yi = at("提醒我明天下午三点一刻喝水");
  assert.ok(yi.ok);
  if (!yi.ok) return;
  const p = zonedParts(new Date(yi.spec.whenInstant!), TZ);
  assert.equal(p.hour, 15);
  assert.equal(p.minute, 15);

  const cha = at("提醒我明天下午差一刻四点喝水");
  assert.ok(cha.ok);
  if (!cha.ok) return;
  const pc = zonedParts(new Date(cha.spec.whenInstant!), TZ);
  assert.equal(pc.hour, 15);
  assert.equal(pc.minute, 45);
});

test("V-CRON-NL: 下下周一 / week after next Monday", () => {
  // REF Fri 2026-10-09 → next Mon 10-12 → week after = 10-19
  const zh = at("提醒我下下周一早上九点开会");
  const en = at("Remind me week after next Monday at 9am to meet");
  assert.ok(zh.ok && en.ok);
  if (!zh.ok || !en.ok) return;
  assert.equal(zonedParts(new Date(zh.spec.whenInstant!), TZ).day, 19);
  assert.equal(zonedParts(new Date(en.spec.whenInstant!), TZ).day, 19);
});

test("V-CRON-NL: Friday week", () => {
  // next Friday = 10-16; Friday week = +7 → 10-23
  const r = at("Remind me Friday week at 10am to ship");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(zonedParts(new Date(r.spec.whenInstant!), TZ).day, 23);
});

test("V-CRON-NL: Oct 20 at 3pm / 10月20日", () => {
  const en = at("Remind me Oct 20 at 3pm to call");
  const zh = at("提醒我10月20日下午3点打电话");
  assert.ok(en.ok && zh.ok);
  if (!en.ok || !zh.ok) return;
  const pe = zonedParts(new Date(en.spec.whenInstant!), TZ);
  const pz = zonedParts(new Date(zh.spec.whenInstant!), TZ);
  assert.equal(pe.month, 10);
  assert.equal(pe.day, 20);
  assert.equal(pe.hour, 15);
  assert.equal(pz.day, 20);
  assert.equal(pz.hour, 15);
});

test("V-CRON-NL: this weekend asks without clock; resolves with clock", () => {
  const ask = at("Remind me this weekend to relax");
  assert.equal(ask.ok, false);
  if (!ask.ok) {
    assert.equal(ask.reason, "missing_time");
    assert.ok(ask.candidates && ask.candidates.length >= 2);
    // Candidates must resolve alone to the intended DOW (V-UX-14 propose path).
    for (const c of ask.candidates!) {
      const picked = at(c);
      assert.ok(picked.ok, c);
      if (!picked.ok) continue;
      const dow = zonedParts(new Date(picked.spec.whenInstant!), TZ).dow;
      assert.ok(dow === 0 || dow === 6, `${c} → dow ${dow}`);
    }
    const sun = ask.candidates!.find((c) => /sunday|周日|sonntag|dimanche|domenica|日曜|일요일/i.test(c));
    assert.ok(sun);
    const sunR = at(sun!);
    assert.ok(sunR.ok);
    if (sunR.ok) {
      assert.equal(zonedParts(new Date(sunR.spec.whenInstant!), TZ).dow, 0);
    }
  }
  const ok = at("Remind me this weekend at 10am to relax");
  assert.ok(ok.ok);
  if (!ok.ok) return;
  // REF = Friday → Saturday 10-10
  assert.equal(zonedParts(new Date(ok.spec.whenInstant!), TZ).day, 10);
  assert.equal(zonedParts(new Date(ok.spec.whenInstant!), TZ).dow, 6);
});

test("V-CRON-NL: bare Sunday honors weekday (not bare-clock tomorrow)", () => {
  const r = at("Remind me Sunday at 10am to call");
  assert.ok(r.ok);
  if (!r.ok) return;
  const p = zonedParts(new Date(r.spec.whenInstant!), TZ);
  assert.equal(p.dow, 0);
  assert.equal(p.day, 11);
});

test("V-CRON-NL: 这周六 / 本周日 honor weekday", () => {
  const sat = at("提醒我这周六上午10点打电话");
  const sun = at("提醒我本周日上午10点打电话");
  assert.ok(sat.ok && sun.ok);
  if (!sat.ok || !sun.ok) return;
  assert.equal(zonedParts(new Date(sat.spec.whenInstant!), TZ).dow, 6);
  assert.equal(zonedParts(new Date(sun.spec.whenInstant!), TZ).dow, 0);
});

test("V-CRON-NL: past this Friday returns candidates", () => {
  const past = at("Remind me this Friday at 9am to stretch");
  assert.equal(past.ok, false);
  if (!past.ok) {
    assert.equal(past.reason, "missing_time");
    assert.ok(past.candidates?.some((c) => /next Friday/i.test(c)));
  }
});

test("V-CRON-NL: every other Monday → ambiguous with candidates", () => {
  const r = at("Remind me every other Monday at 9am to sync");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.reason, "ambiguous");
    assert.ok(r.candidates && r.candidates.length >= 1);
  }
});

test("V-CRON-NL: every month/year without day asks (never invent 1st)", () => {
  const monthAsk = at("Remind me every month at 9am to pay rent");
  assert.equal(monthAsk.ok, false);
  if (!monthAsk.ok) {
    assert.equal(monthAsk.reason, "missing_time");
    assert.match(monthAsk.detail ?? "", /day of month/i);
    assert.ok(monthAsk.candidates?.some((c) => /on the 1st/i.test(c)));
  }
  const monthOk = at("Remind me every month on the 15th at 9am to pay rent");
  assert.ok(monthOk.ok);
  if (monthOk.ok) {
    assert.equal(monthOk.spec.kind, "cron");
    assert.match(String(monthOk.spec.cronExpr ?? ""), /^0 9 15 \* \*$/);
  }
  const yearAsk = at("Remind me every year at 9am to renew");
  assert.equal(yearAsk.ok, false);
  if (!yearAsk.ok) {
    assert.equal(yearAsk.reason, "missing_time");
    assert.match(yearAsk.detail ?? "", /month and day/i);
  }
  const yearOk = at("Remind me every year on January 1 at 9am to renew");
  assert.ok(yearOk.ok);
  if (yearOk.ok) {
    assert.equal(yearOk.spec.kind, "cron");
    assert.match(String(yearOk.spec.cronExpr ?? ""), /^0 9 1 1 \*$/);
  }
  const zhMonth = at("每月15号上午9点提醒我交房租");
  assert.ok(zhMonth.ok);
  if (zhMonth.ok) {
    assert.match(String(zhMonth.spec.cronExpr ?? ""), /15 \* \*$/);
  }
});

test("V-CRON-NL: Monday morning cron is a human label", () => {
  const r = resolveScheduleFromText({
    text: "每周一早上9点，提醒我新的一周开始了",
    referenceNow: REF,
    timeZone: TZ,
    locale: "zh",
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.spec.kind, "cron");
  assert.equal(r.spec.cronExpr, "0 9 * * 1");
  assert.match(r.resolvedLocal, /每周一 09:00/);
  assert.doesNotMatch(r.resolvedLocal, /cron /);
});

test("V-CRON-NL: compound — event vs remind clock (explicit reminder wins)", () => {
  const cases: Array<{
    text: string;
    when: RegExp;
    notWhen?: RegExp;
    msg?: RegExp;
  }> = [
    {
      text: "I have a meeting at 4 pm today, can you remind me at 3 pm",
      when: /15:00/,
      notWhen: /16:00/,
      msg: /meeting at 4/i,
    },
    {
      text: "I have a meeting at 3 pm today, remind me at 2:30 pm",
      when: /14:30/,
      notWhen: /15:00/,
    },
    {
      text: "Remind me at 2:30 pm, I have a meeting at 3 pm today",
      when: /14:30/,
      msg: /meeting at 3/i,
    },
    {
      text: "I have a meeting at 3 pm today, remind me 10 minutes before",
      when: /14:50/,
    },
    {
      text: "我今天下午3点开会，提前10分钟提醒我",
      when: /14:50/,
    },
  ];
  for (const { text, when, notWhen, msg } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.match(r.resolvedLocal, when, text);
    if (notWhen) assert.doesNotMatch(r.resolvedLocal, notWhen, text);
    if (msg) assert.match(r.payload.message ?? "", msg, text);
  }
});

test("V-CRON-NL: compound — polite bare remind still asks (not event fire time)", () => {
  for (const text of [
    "I have a meeting at 3 pm today, could you please remind me",
    "I have a meeting at 3 pm today, would you please remind me",
    "I have a meeting at 3 pm today, please remind me",
  ]) {
    const r = compoundAt(text);
    assert.equal(r.ok, false, text);
    if (!r.ok) {
      assert.equal(r.reason, "ambiguous", text);
      assert.ok(r.candidates && r.candidates.length >= 2, text);
    }
  }
});

test("V-CRON-NL: compound — bare-ask candidates all resolve before event", () => {
  const seed =
    "I have a meeting at 3 pm today, can you remind me?";
  const r = compoundAt(seed);
  assert.equal(r.ok, false);
  if (r.ok || !r.candidates?.length) return;
  const eventMs = new Date("2026-12-15T07:00:00.000Z").getTime(); // 15:00 local
  for (const c of r.candidates) {
    const picked = resolveScheduleFromText({
      text: c,
      referenceNow: COMPOUND_REF,
      timeZone: TZ,
    });
    assert.equal(picked.ok, true, `candidate ${c}`);
    if (!picked.ok) continue;
    const t = new Date(picked.spec.whenInstant!).getTime();
    const isAfter = /after|之后|结束后/.test(c);
    if (isAfter) {
      assert.ok(t >= eventMs, `${c} post-event must be at/after event`);
    } else {
      assert.ok(t < eventMs, `${c} must fire before 15:00 event`);
    }
    assert.ok(t > COMPOUND_REF.getTime(), `${c} must be in the future`);
  }
});

test("V-CRON-NL: compound — message extraction (notify body)", () => {
  const cases: Array<{ text: string; msg: RegExp }> = [
    {
      text: "I have a meeting at 3 pm today, can you remind me at 14:30",
      msg: /meeting at 3 pm today/i,
    },
    {
      text: "Remind me at 3 pm and I have a meeting with the board",
      msg: /meeting with the board/i,
    },
    {
      text: "提醒我下午3点，明天要交报告",
      msg: /报告/,
    },
  ];
  for (const { text, msg } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, text);
    if (!r.ok) continue;
    assert.match(r.payload.message ?? "", msg, text);
    assert.match(extractScheduleMessage(text), msg, `extractScheduleMessage: ${text}`);
  }
});

test("V-CRON-NL: compound — does not break simple non-compound reminds", () => {
  const simple = at("Remind me tomorrow at 9am to stretch");
  assert.ok(simple.ok);
  if (!simple.ok) return;
  const p = zonedParts(new Date(simple.spec.whenInstant!), TZ);
  assert.equal(p.day, 10);
  assert.equal(p.hour, 9);
  assert.match(simple.payload.message ?? "", /stretch/i);

  const dur = compoundAt("Remind me in 45 minutes to check email");
  assert.ok(dur.ok);
  if (dur.ok) {
    assert.equal(
      new Date(dur.spec.whenInstant!).getTime(),
      COMPOUND_REF.getTime() + 45 * 60_000,
    );
  }
});

test("V-CRON-NL: compound — remind-first stays ok when later clause names another clock", () => {
  const r = compoundAt("Remind me at 2 pm and I have a meeting at 3 pm");
  assert.ok(r.ok, JSON.stringify(r));
  if (!r.ok) return;
  assert.match(r.resolvedLocal, /14:00/);
  assert.doesNotMatch(r.resolvedLocal, /15:00/);
});

test("V-CRON-NL: compound — ZH lead paraphrases", () => {
  const cases = [
    {
      text: "明天下午两点面试，提前45分钟提醒我",
      when: /2026-12-16 13:15/,
    },
    {
      text: "今晚8点看球，提前一刻钟提醒我",
      when: /19:45/,
    },
  ];
  for (const { text, when } of cases) {
    const r = compoundAt(text);
    assert.ok(r.ok, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.match(r.resolvedLocal, when, text);
  }
});

test("V-CRON-NL: compound — EN ahead/before paraphrase same instant", () => {
  const a = compoundAt(
    "Lunch at noon tomorrow, remind me 30 minutes ahead",
  );
  const b = compoundAt(
    "Lunch at noon tomorrow, remind me 30 minutes before",
  );
  assert.ok(a.ok && b.ok, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
  if (!a.ok || !b.ok) return;
  assert.equal(a.spec.whenInstant, b.spec.whenInstant);
  assert.match(a.resolvedLocal, /11:30/);
});

test("V-CRON-NL: compound — bare ask near event → missing_time when no future lead", () => {
  const ref = new Date("2026-12-15T06:45:00.000Z"); // 14:45 Shanghai
  const r = resolveScheduleFromText({
    text: "Meeting at 3 pm today, remind me",
    referenceNow: ref,
    timeZone: TZ,
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(
      r.reason === "missing_time" || r.reason === "ambiguous",
      r.reason,
    );
    if (r.reason === "ambiguous") {
      for (const c of r.candidates ?? []) {
        const p = resolveScheduleFromText({ text: c, referenceNow: ref, timeZone: TZ });
        if (p.ok) {
          assert.ok(new Date(p.spec.whenInstant!).getTime() > ref.getTime());
        }
      }
    }
  }
});

test("V-CRON-NL: compound — choice pick absolute clock phrase from bare ask", () => {
  const r = compoundAt("I have a meeting at 3 pm today, can you remind me?");
  assert.equal(r.ok, false);
  if (r.ok || !r.candidates) return;
  const clockPick =
    r.candidates.find((c) => /^today at 2:30/i.test(c)) ??
    r.candidates.find((c) => /^today at /i.test(c));
  assert.ok(clockPick, r.candidates.join(" | "));
  const picked = resolveScheduleFromText({
    text: clockPick!,
    referenceNow: COMPOUND_REF,
    timeZone: TZ,
  });
  assert.ok(picked.ok);
  if (picked.ok) {
    const t = new Date(picked.spec.whenInstant!).getTime();
    assert.ok(t < new Date("2026-12-15T07:00:00.000Z").getTime());
    assert.ok(t > COMPOUND_REF.getTime());
  }
});

test("V-CRON-NL: compound — post-event lag (after / 之后)", () => {
  const cases = [
    {
      text: "Meeting at 3 pm today, remind me 10 minutes after",
      when: /15:10/,
    },
    {
      text: "I have a meeting at 3 pm today, remind me after the meeting",
      when: /15:00/,
    },
    {
      text: "我今天下午3点开会，结束后15分钟提醒我",
      when: /15:15/,
    },
    {
      text: "今天下午3点有个会，会议之后10分钟提醒我",
      when: /15:10/,
    },
  ];
  for (const { text, when } of cases) {
    const r = compoundAt(text);
    assert.equal(r.ok, true, `${text} → ${JSON.stringify(r)}`);
    if (!r.ok) continue;
    assert.match(r.resolvedLocal, when, text);
    assert.ok(
      new Date(r.spec.whenInstant!).getTime() >=
        new Date("2026-12-15T07:00:00.000Z").getTime(),
      "post-event must be at or after event instant",
    );
  }
});

test("V-CRON-NL: compound — custom lead 7 minutes (user-stated)", () => {
  const en = compoundAt(
    "I have a meeting at 3 pm today, remind me 7 minutes before",
  );
  assert.ok(en.ok, JSON.stringify(en));
  if (en.ok) assert.match(en.resolvedLocal, /14:53/);

  const zh = compoundAt("我今天下午3点开会，提前7分钟提醒我");
  assert.ok(zh.ok, JSON.stringify(zh));
  if (zh.ok) assert.match(zh.resolvedLocal, /14:53/);

  const loose = compoundAt(
    "I have a meeting at 3 pm today remind me 7 minutes before",
  );
  assert.ok(loose.ok, JSON.stringify(loose));
  if (loose.ok) assert.match(loose.resolvedLocal, /14:53/);
});

test("V-CRON-NL: compound — loose ZH without comma (提前)", () => {
  const r = compoundAt("我今天下午3点开会请提前10分钟提醒我", "zh");
  assert.ok(r.ok, JSON.stringify(r));
  if (r.ok) assert.match(r.resolvedLocal, /14:50/);
});

test("V-CRON-NL: compound — near-miss rephrase resolves (no comma)", () => {
  const r = compoundAt(
    "I have a meeting at 3 pm today can you remind me 15 minutes before",
  );
  assert.equal(r.ok, true, JSON.stringify(r));
  if (r.ok) assert.match(r.resolvedLocal, /14:45/);
});

test("V-CRON-NL: compound — bare ask includes after-meeting candidates", () => {
  const r = compoundAt("I have a meeting at 3 pm today, can you remind me?");
  assert.equal(r.ok, false);
  if (!r.ok && r.candidates) {
    const after = r.candidates.find((c) =>
      /minutes after|after the meeting|结束后|之后/.test(c),
    );
    assert.ok(after, r.candidates.join(" | "));
    const picked = resolveScheduleFromText({
      text: after!,
      referenceNow: COMPOUND_REF,
      timeZone: TZ,
    });
    assert.ok(picked.ok, after);
    if (picked.ok) {
      assert.ok(
        new Date(picked.spec.whenInstant!).getTime() >=
          new Date("2026-12-15T07:00:00.000Z").getTime(),
      );
    }
  }
});

test("V-CRON-NL: post-event must not steal global duration after N hours", () => {
  const r = compoundAt("Remind me after 2 hours to stretch");
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(
      new Date(r.spec.whenInstant!).getTime(),
      COMPOUND_REF.getTime() + 2 * 3_600_000,
    );
  }
});

test("V-CRON-NL: DST spring gap civil time → ambiguous", () => {
  // 2026-03-08 America/New_York springs forward; 2:30 does not exist.
  const ref = new Date("2026-03-07T12:00:00.000Z");
  const r = resolveScheduleFromText({
    text: "Remind me tomorrow at 2:30am to check",
    referenceNow: ref,
    timeZone: "America/New_York",
  });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.reason, "ambiguous");
    assert.match(r.detail ?? "", /DST/i);
  }
});
