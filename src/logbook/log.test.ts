import { describe, expect, it } from "vitest";
import { AdifDocument } from "../types/adif";
import {
  apply,
  duplicateIds,
  emptyLog,
  fromAdifDocument,
  logStats,
  matchesSearch,
  parseSearch,
  sortingAfterFieldRename,
  toAdifDocument,
} from "./log";

function doc(records: Record<string, string>[], columns = Object.keys(records[0] ?? {})): AdifDocument {
  return { header_text: "Station log", headers: { APP_NOTE: "keep" }, columns, records };
}

function logWith(records: Record<string, string>[]) {
  return fromAdifDocument(doc(records));
}

describe("QSO ids", () => {
  it("assigns increasing ids and strips them on the way back to ADIF", () => {
    const log = logWith([{ CALL: "K1A" }, { CALL: "K2B" }]);
    expect(log.qsos.map((qso) => qso.id)).toEqual([1, 2]);
    expect(log.nextId).toBe(3);
    const exported = toAdifDocument(log);
    expect(exported.records).toEqual([{ CALL: "K1A" }, { CALL: "K2B" }]);
    expect(JSON.stringify(exported)).not.toContain('"id"');
  });

  it("keeps the same id on the same QSO when a new QSO is prepended", () => {
    const log = logWith([{ CALL: "K1A" }, { CALL: "K2B" }]);
    const kept = log.qsos[1].id;
    const next = apply(log, new Set(), {
      type: "NEW_QSO",
      now: new Date("2026-01-02T03:04:00Z"),
    }).log;
    expect(next.qsos[0].fields).toMatchObject({
      QSO_DATE: "20260102",
      TIME_ON: "0304",
      CALL: "",
      BAND: "20m",
      MODE: "FT8",
    });
    expect(next.qsos.find((qso) => qso.id === kept)?.fields.CALL).toBe("K2B");
    expect(next.nextId).toBe(4);
    expect(next.fields).toEqual(expect.arrayContaining(["QSO_DATE", "TIME_ON", "CALL", "BAND", "MODE"]));
  });

  it("mints fresh ids when merging and keeps the open header", () => {
    const log = logWith([{ CALL: "K1A" }]);
    const incoming = doc([{ CALL: "K2B", NOTES: "park" }], ["CALL", "NOTES"]);
    incoming.header_text = "other header";
    incoming.headers = { APP_NOTE: "discard" };
    const next = apply(log, new Set(), { type: "MERGE", incoming }).log;
    expect(next.headerText).toBe("Station log");
    expect(next.headers).toEqual({ APP_NOTE: "keep" });
    expect(next.qsos.map((qso) => qso.fields.CALL)).toEqual(["K1A", "K2B"]);
    expect(next.qsos[1].id).toBe(2);
    expect(next.fields).toContain("NOTES");
    expect(next.nextId).toBe(3);
  });
});

describe("field order", () => {
  it("pulls known fields to the front in priority order", () => {
    const log = fromAdifDocument(doc(
      [{ NOTES: "x", CALL: "K1A", COMMENT: "hi" }],
      ["NOTES", "CALL", "COMMENT"],
    ));
    expect(log.fields).toEqual(["CALL", "COMMENT", "NOTES"]);
  });
});

describe("search expressions", () => {
  const fields = { CALL: "K1ABC", MODE: "FT8" };

  it("treats plain text as a literal and /pattern/i as a regex", () => {
    expect(parseSearch("FT8")).toEqual({ kind: "literal", text: "FT8" });
    expect(parseSearch("/ft8/i")).toEqual({ kind: "regex", source: "ft8", flags: "i" });
    expect(matchesSearch(fields, "ft8")).toBe(false);
    expect(matchesSearch(fields, "/ft8/i")).toBe(true);
    expect(matchesSearch(fields, "/nope/")).toBe(false);
  });

  it("rejects flags other than i and a broken pattern", () => {
    expect(parseSearch("/ft8/g").kind).toBe("invalid");
    expect(parseSearch("/[/").kind).toBe("invalid");
    expect(matchesSearch(fields, "/[/")).toBe(true);
  });

  it("treats an empty find and // as no pattern", () => {
    expect(parseSearch("").kind).toBe("empty");
    expect(parseSearch("//").kind).toBe("empty");
  });
});

describe("edits", () => {
  it("does not change a QSO when find is empty or the pattern is broken", () => {
    const log = logWith([{ CALL: "FT8" }]);
    const scope = new Set([log.qsos[0].id]);
    const empty = apply(log, scope, { type: "REPLACE", field: "CALL", find: "", replace: "-" });
    expect(empty.error).toBeUndefined();
    expect(empty.log).toBe(log);
    const slashes = apply(log, scope, { type: "REPLACE", field: "CALL", find: "//", replace: "-" });
    expect(slashes.log).toBe(log);
    const broken = apply(log, scope, { type: "REPLACE", field: "CALL", find: "/[/", replace: "-" });
    expect(broken.log).toBe(log);
    expect(broken.error).toBeTruthy();
  });

  it("replaces every literal match and inserts regex replacements as text", () => {
    const log = logWith([{ MODE: "FT8 FT8" }]);
    const scope = new Set([log.qsos[0].id]);
    const literal = apply(log, scope, {
      type: "REPLACE", field: "MODE", find: "FT8", replace: "CW",
    }).log;
    expect(literal.qsos[0].fields.MODE).toBe("CW CW");
    const regex = apply(log, scope, {
      type: "REPLACE", field: "MODE", find: "/ft8/i", replace: "$1",
    }).log;
    expect(regex.qsos[0].fields.MODE).toBe("$1 $1");
  });

  it("does not turn a comma frequency into a band", () => {
    const log = logWith([{ FREQ: "7,074", BAND: "" }]);
    const scope = new Set([log.qsos[0].id]);
    const next = apply(log, scope, { type: "DERIVE_BAND", overwrite: true }).log;
    expect(next.qsos[0].fields.BAND).toBe("");
    expect(next).toBe(log);
  });

  it("fills a blank band and overwrites only when asked", () => {
    const log = logWith([
      { FREQ: "14.074", BAND: "" },
      { FREQ: "14.074", BAND: "40m" },
    ]);
    const scope = new Set(log.qsos.map((qso) => qso.id));
    const filled = apply(log, scope, { type: "DERIVE_BAND", overwrite: false }).log;
    expect(filled.qsos[0].fields.BAND).toBe("20m");
    expect(filled.qsos[1].fields.BAND).toBe("40m");
    const overwritten = apply(filled, scope, { type: "DERIVE_BAND", overwrite: true }).log;
    expect(overwritten.qsos[1].fields.BAND).toBe("20m");
  });

  it("stores a typed value in uppercase", () => {
    const log = logWith([{ CALL: "K1A" }]);
    const scope = new Set([log.qsos[0].id]);
    const edited = apply(log, scope, { type: "SET_CELL", field: "CALL", value: "k1b" }).log;
    expect(edited.qsos[0].fields.CALL).toBe("K1B");
    const same = apply(edited, scope, { type: "SET_CELL", field: "CALL", value: "k1b" });
    expect(same.log).toBe(edited);
    const filled = apply(edited, scope, { type: "FILL", field: "NAME", value: "ada", onlyEmpty: false }).log;
    expect(filled.qsos[0].fields.NAME).toBe("ADA");
    const replaced = apply(filled, scope, {
      type: "REPLACE", field: "NAME", find: "ADA", replace: "bob",
    }).log;
    expect(replaced.qsos[0].fields.NAME).toBe("BOB");
    const lower = apply(replaced, scope, { type: "CASE", field: "NAME", mode: "LOWER" }).log;
    expect(lower.qsos[0].fields.NAME).toBe("bob");
  });

  it("deletes only the QSOs in scope", () => {
    const log = logWith([{ CALL: "K1A" }, { CALL: "K2B" }]);
    const next = apply(log, new Set([log.qsos[0].id]), { type: "DELETE" }).log;
    expect(next.qsos.map((qso) => qso.fields.CALL)).toEqual(["K2B"]);
  });
});

describe("duplicates", () => {
  it("selects later QSOs and ignores a blank callsign", () => {
    const log = logWith([
      { CALL: "k1a", BAND: "20M", MODE: "ft8", QSO_DATE: "20260101", TIME_ON: "120059" },
      { CALL: "K1A", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "120030" },
      { CALL: "K1A", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "1200" },
      { CALL: "", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "1200" },
      { CALL: "  ", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "1200" },
    ]);
    expect(duplicateIds(log)).toEqual([log.qsos[1].id, log.qsos[2].id]);
  });
});

describe("ADIF Master log tools", () => {
  it("copies TIME_ON into TIME_OFF and pads short times to HHMMSS", () => {
    const log = logWith([{ TIME_ON: "1200", TIME_OFF: "" }]);
    const scope = new Set(log.qsos.map((qso) => qso.id));
    const copied = apply(log, scope, { type: "TIME_OFF_FROM_ON" }).log;
    expect(copied.qsos[0].fields.TIME_OFF).toBe("1200");
    const fixed = apply(copied, scope, { type: "FIX_TIME" }).log;
    expect(fixed.qsos[0].fields.TIME_ON).toBe("120000");
    expect(fixed.qsos[0].fields.TIME_OFF).toBe("120000");
  });

  it("duplicates a QSO with a new id and moves it down", () => {
    const log = logWith([{ CALL: "K1A" }, { CALL: "K2B" }]);
    const first = log.qsos[0].id;
    const copied = apply(log, new Set([first]), { type: "DUPLICATE" }).log;
    expect(copied.qsos.map((qso) => qso.fields.CALL)).toEqual(["K1A", "K1A", "K2B"]);
    expect(copied.qsos[1].id).not.toBe(first);
    const moved = apply(copied, new Set([copied.qsos[1].id]), { type: "MOVE_QSO", direction: "down" }).log;
    expect(moved.qsos.map((qso) => qso.fields.CALL)).toEqual(["K1A", "K2B", "K1A"]);
  });

  it("sorts by date and time, with a missing date last", () => {
    const log = logWith([
      { CALL: "C", QSO_DATE: "20260102", TIME_ON: "0100" },
      { CALL: "A", QSO_DATE: "20260101", TIME_ON: "2300" },
      { CALL: "B", QSO_DATE: "", TIME_ON: "0000" },
    ]);
    const next = apply(log, new Set(), { type: "SORT_BY_TIME" }).log;
    expect(next.qsos.map((qso) => qso.fields.CALL)).toEqual(["A", "C", "B"]);
  });

  it("splits a field on the first separator and adds several fields at once", () => {
    const log = logWith([{ COMMENT: "US-4555 KFF-4555" }]);
    const scope = new Set([log.qsos[0].id]);
    const split = apply(log, scope, {
      type: "SPLIT_FIELD", field: "COMMENT", separator: " ", into: "SIG_INFO",
    }).log;
    expect(split.qsos[0].fields.COMMENT).toBe("US-4555");
    expect(split.qsos[0].fields.SIG_INFO).toBe("KFF-4555");
    const added = apply(split, new Set(), { type: "ADD_FIELD", name: "POTA_REF, MY_POTA_REF" }).log;
    expect(added.fields.slice(-2)).toEqual(["POTA_REF", "MY_POTA_REF"]);
  });

  it("fills FREQ from BAND without touching a frequency that is already set", () => {
    const log = logWith([{ BAND: "20m", FREQ: "" }, { BAND: "20m", FREQ: "14.200" }]);
    const scope = new Set(log.qsos.map((qso) => qso.id));
    const next = apply(log, scope, { type: "FREQ_FROM_BAND", overwrite: false }).log;
    expect(next.qsos[0].fields.FREQ).toBe("14.074");
    expect(next.qsos[1].fields.FREQ).toBe("14.200");
  });

  it("counts QSOs, callsigns, bands, and modes", () => {
    const log = logWith([
      { CALL: "k1a", BAND: "20m", MODE: "FT8" },
      { CALL: "K1A", BAND: "20m", MODE: "ft8" },
      { CALL: "K2B", BAND: "40m", MODE: "CW" },
    ]);
    expect(logStats(log)).toMatchObject({
      qsos: 3,
      calls: 2,
      byBand: [{ name: "20m", count: 2 }, { name: "40m", count: 1 }],
      byMode: [{ name: "FT8", count: 2 }, { name: "CW", count: 1 }],
    });
  });
});

describe("field rename", () => {
  it("renames a field in place and moves each stored value", () => {
    const source = doc(
      [{ CALL: "K1A", COMMENT: "park" }, { CALL: "K2B" }, { CALL: "K3C", COMMENT: "  " }, { CALL: "K4D", COMMENT: "" }],
      ["CALL", "COMMENT"],
    );
    source.headers = { PROGRAMID: "app", APP_NOTE: "keep" };
    const log = fromAdifDocument(source);
    const result = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "COMMENT", to: " notes ", combine: false,
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toEqual(["CALL", "NOTES"]);
    expect(result.log.headers).toEqual({ PROGRAMID: "app", APP_NOTE: "keep" });
    expect(result.log.qsos.map((qso) => qso.fields)).toEqual([
      { CALL: "K1A", NOTES: "park" },
      { CALL: "K2B" },
      { CALL: "K3C", NOTES: "  " },
      { CALL: "K4D", NOTES: "" },
    ]);
  });

  it("refuses an illegal field name without changing the log", () => {
    const log = logWith([{ CALL: "K1A", COMMENT: "park" }]);
    for (const to of ["MY NAME", "CAFÉ", "", "   "]) {
      const result = apply(log, new Set(), {
        type: "RENAME_FIELD", from: "COMMENT", to, combine: false,
      });
      expect(result.log).toBe(log);
      expect(result.error).toBe("Field names are A–Z, 0–9, and underscores");
    }
  });

  it("does not change the log when the new name is the same field", () => {
    const log = logWith([{ CALL: "K1A" }]);
    const result = apply(log, new Set([log.qsos[0].id]), {
      type: "RENAME_FIELD", from: "CALL", to: "call", combine: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.log).toBe(log);
  });

  it("refuses a field that is not on the log", () => {
    const log = logWith([{ CALL: "K1A" }]);
    const result = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "NOTES", to: "COMMENT", combine: false,
    });
    expect(result.log).toBe(log);
    expect(result.error).toBe("That field is not on the log");
  });

  it("refuses to combine unless asked when the new name is already a QSO field", () => {
    const log = logWith([{ COMMENT: "keep", NOTES: "move" }]);
    const result = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "NOTES", to: "comment", combine: false,
    });
    expect(result.log).toBe(log);
    expect(result.error).toBe("That field already exists");
  });

  it("keeps a stored value and fills an empty one when combining", () => {
    const log = fromAdifDocument(doc([
      { NOTES: "from-notes", COMMENT: "stay", CALL: "K1A" },
      { NOTES: "fill", COMMENT: "", CALL: "K2B" },
      { NOTES: "only", CALL: "K3C" },
      { NOTES: "lose", COMMENT: "  ", CALL: "K4D" },
      { NOTES: "", CALL: "K5E" },
      { COMMENT: "", NOTES: "", CALL: "K6F" },
    ], ["NOTES", "COMMENT", "CALL"]));
    expect(log.fields).toEqual(["CALL", "COMMENT", "NOTES"]);
    const result = apply(log, new Set([log.qsos[0].id]), {
      type: "RENAME_FIELD", from: "NOTES", to: "COMMENT", combine: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toEqual(["CALL", "COMMENT"]);
    expect(result.log.qsos.map((qso) => qso.fields)).toEqual([
      { CALL: "K1A", COMMENT: "stay" },
      { CALL: "K2B", COMMENT: "fill" },
      { CALL: "K3C", COMMENT: "only" },
      { CALL: "K4D", COMMENT: "  " },
      { CALL: "K5E" },
      { CALL: "K6F", COMMENT: "" },
    ]);
  });

  it("renames onto a header field without combining or changing the header", () => {
    const source = doc([{ COMMENT: "qso" }], ["COMMENT"]);
    source.headers = { PROGRAMID: "app", APP_NOTE: "keep" };
    const log = fromAdifDocument(source);
    const result = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "COMMENT", to: "PROGRAMID", combine: false,
    });
    expect(result.error).toBeUndefined();
    expect(result.log.headers).toEqual({ PROGRAMID: "app", APP_NOTE: "keep" });
    expect(result.log.fields).toEqual(["PROGRAMID"]);
    expect(result.log.qsos[0].fields).toEqual({ PROGRAMID: "qso" });
  });

  it("stores a name that starts with a digit or an underscore", () => {
    const log = logWith([{ COMMENT: "x" }]);
    const result = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "COMMENT", to: "_2m", combine: false,
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toContain("_2M");
    expect(result.log.qsos[0].fields._2M).toBe("x");
    expect(result.log.qsos[0].fields.COMMENT).toBeUndefined();
  });

  it("changes which QSOs are duplicates when CALL is renamed", () => {
    const log = logWith([
      { CALL: "K1A", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "1200" },
      { CALL: "K1A", BAND: "20m", MODE: "FT8", QSO_DATE: "20260101", TIME_ON: "1200" },
    ]);
    expect(duplicateIds(log)).toEqual([log.qsos[1].id]);
    const renamed = apply(log, new Set(), {
      type: "RENAME_FIELD", from: "CALL", to: "OPERATOR", combine: false,
    }).log;
    expect(renamed.qsos[0].fields.OPERATOR).toBe("K1A");
    expect(renamed.qsos[0].fields.CALL).toBeUndefined();
    expect(duplicateIds(renamed)).toEqual([]);
  });
});

describe("sorting after a field rename", () => {
  it("keeps a grid sorted by the renamed field under the new name", () => {
    const sorting = [{ id: "NOTES", desc: false }, { id: "CALL", desc: true }];
    expect(sortingAfterFieldRename(sorting, "NOTES", "COMMENT")).toEqual([
      { id: "COMMENT", desc: false },
      { id: "CALL", desc: true },
    ]);
  });

  it("keeps the surviving field's direction when the grid sorts by both combined fields", () => {
    expect(sortingAfterFieldRename(
      [{ id: "COMMENT", desc: false }, { id: "NOTES", desc: true }],
      "NOTES",
      "COMMENT",
    )).toEqual([{ id: "COMMENT", desc: false }]);
    expect(sortingAfterFieldRename(
      [{ id: "NOTES", desc: true }, { id: "COMMENT", desc: false }],
      "NOTES",
      "COMMENT",
    )).toEqual([{ id: "COMMENT", desc: false }]);
  });

  it("leaves the sort list unchanged when the renamed field is not a separate key", () => {
    const sorting = [{ id: "CALL", desc: true }];
    expect(sortingAfterFieldRename(sorting, "NOTES", "COMMENT")).toBe(sorting);
    expect(sortingAfterFieldRename(sorting, "CALL", "CALL")).toBe(sorting);
  });
});

describe("field clone", () => {
  it("copies every QSO immediately after the source even when scope is one QSO", () => {
    const log = logWith([
      { CALL: "K1A", NOTES: "park" },
      { CALL: "K2B", NOTES: "   " },
      { CALL: "K3C", NOTES: "" },
      { CALL: "K4D" },
    ]);
    const result = apply(log, new Set([log.qsos[0].id]), {
      type: "CLONE_FIELD", source: "NOTES", name: "NOTES_2",
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toEqual(["CALL", "NOTES", "NOTES_2"]);
    expect(result.log.qsos.map((qso) => qso.fields.NOTES_2)).toEqual(["park", "   ", "", undefined]);
    expect(result.log.qsos[3].fields).not.toHaveProperty("NOTES_2");
    expect(result.log.qsos.map((qso) => qso.fields.NOTES)).toEqual(["park", "   ", "", undefined]);
    expect(result.log.qsos.map((qso) => qso.id)).toEqual(log.qsos.map((qso) => qso.id));
    expect(result.log.headers).toEqual({ APP_NOTE: "keep" });
  });

  it("adds an empty field immediately after a source that has no values", () => {
    const log = fromAdifDocument(doc([{ CALL: "K1A" }], ["CALL", "NOTES"]));
    const result = apply(log, new Set(), {
      type: "CLONE_FIELD", source: "NOTES", name: "NOTES_2",
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toEqual(["CALL", "NOTES", "NOTES_2"]);
    expect(result.log.qsos[0].fields).toEqual({ CALL: "K1A" });
    expect(result.log).not.toBe(log);
  });

  it("stores a trimmed name in uppercase", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    const result = apply(log, new Set(), {
      type: "CLONE_FIELD", source: "NOTES", name: "  notes_2  ",
    });
    expect(result.error).toBeUndefined();
    expect(result.log.fields).toEqual(["CALL", "NOTES", "NOTES_2"]);
    expect(result.log.qsos[0].fields.NOTES_2).toBe("park");
  });

  it("refuses a name that is not one token of letters, digits, and underscores", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    for (const name of ["MY NAME", "CAFÉ", "", "   ", "NOTES,2", "NO-TE"]) {
      const result = apply(log, new Set(), { type: "CLONE_FIELD", source: "NOTES", name });
      expect(result.log).toBe(log);
      expect(result.error).toBe("Field names are A–Z, 0–9, and underscores");
    }
  });

  it("refuses a source that is not already on the log", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    const result = apply(log, new Set(), {
      type: "CLONE_FIELD", source: "MY_GRIDSQUARE", name: "NOTES_2",
    });
    expect(result.log).toBe(log);
    expect(result.error).toBe("Choose a field that is already on the log");
  });

  it("refuses a name that is already a QSO field, including the source in another case", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    for (const name of ["call", "CALL", "notes"]) {
      const result = apply(log, new Set(), { type: "CLONE_FIELD", source: "NOTES", name });
      expect(result.log).toBe(log);
      expect(result.error).toBe("That field already exists");
    }
  });

  it("leaves a header field of the same name unchanged", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    const result = apply(log, new Set(), {
      type: "CLONE_FIELD", source: "NOTES", name: "app_note",
    });
    expect(result.error).toBeUndefined();
    expect(result.log.headers).toBe(log.headers);
    expect(result.log.headers).toEqual({ APP_NOTE: "keep" });
    expect(result.log.fields).toEqual(["CALL", "NOTES", "APP_NOTE"]);
    expect(result.log.qsos[0].fields.APP_NOTE).toBe("park");
    expect(result.log.qsos[0].fields.NOTES).toBe("park");
  });

  it("accepts a name that starts with a digit or an underscore and inserts it after the source", () => {
    const log = logWith([{ CALL: "K1A", NOTES: "park" }]);
    const first = apply(log, new Set(), { type: "CLONE_FIELD", source: "NOTES", name: "2m" }).log;
    expect(first.fields).toEqual(["CALL", "NOTES", "2M"]);
    const second = apply(first, new Set(), { type: "CLONE_FIELD", source: "NOTES", name: "_alt" }).log;
    expect(second.fields).toEqual(["CALL", "NOTES", "_ALT", "2M"]);
    expect(second.qsos[0].fields["2M"]).toBe("park");
    expect(second.qsos[0].fields._ALT).toBe("park");
  });
});

describe("empty log", () => {
  it("starts with the starter fields", () => {
    expect(emptyLog().fields).toEqual([
      "QSO_DATE", "TIME_ON", "CALL", "BAND", "FREQ", "MODE", "RST_SENT", "RST_RCVD", "GRIDSQUARE",
    ]);
  });
});
