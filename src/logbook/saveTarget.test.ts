import { describe, expect, it } from "vitest";
import { adifSaveDefaultPath, adifSaveSuccess } from "./saveTarget";

describe("ADIF save default path", () => {
  it("starts from logbook_edited.adi when no file is open", () => {
    expect(adifSaveDefaultPath(null)).toBe("logbook_edited.adi");
  });

  it("uses the open file's full path when a file is open", () => {
    expect(adifSaveDefaultPath("/logs/station.adi")).toBe("/logs/station.adi");
  });
});

describe("ADIF save success", () => {
  it("keeps the open path and does not remember a path when the dialog is cancelled", () => {
    const recent = ["/logs/station.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: null,
      fromDialog: true,
      succeeded: false,
    });
    expect(result.openPath).toBe("/logs/station.adi");
    expect(result.recent).toBe(recent);
  });

  it("keeps the open path and does not remember a path when Save As fails", () => {
    const recent = ["/logs/station.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: "/logs/copy.adi",
      fromDialog: true,
      succeeded: false,
    });
    expect(result.openPath).toBe("/logs/station.adi");
    expect(result.recent).toBe(recent);
  });

  it("keeps no open path and does not remember a path when the first Save fails", () => {
    const recent = ["/logs/older.adi"];
    const result = adifSaveSuccess({
      openPath: null,
      recent,
      chosenPath: "/logs/new.adi",
      fromDialog: true,
      succeeded: false,
    });
    expect(result.openPath).toBeNull();
    expect(result.recent).toBe(recent);
  });

  it("keeps the open path and does not remember a path when an overwrite fails", () => {
    const recent = ["/logs/station.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: "/logs/station.adi",
      fromDialog: false,
      succeeded: false,
    });
    expect(result.openPath).toBe("/logs/station.adi");
    expect(result.recent).toBe(recent);
  });

  it("keeps the open path and the recent list when overwriting", () => {
    const recent = ["/logs/older.adi", "/logs/station.adi", "/logs/other.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: "/logs/station.adi",
      fromDialog: false,
      succeeded: true,
    });
    expect(result.openPath).toBe("/logs/station.adi");
    expect(result.recent).toEqual(["/logs/older.adi", "/logs/station.adi", "/logs/other.adi"]);
    expect(result.recent).toBe(recent);
  });

  it("keeps the open path and the recent list when the dialog chooses the open file", () => {
    const recent = ["/logs/older.adi", "/logs/station.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: "/logs/station.adi",
      fromDialog: true,
      succeeded: true,
    });
    expect(result.openPath).toBe("/logs/station.adi");
    expect(result.recent).toEqual(["/logs/older.adi", "/logs/station.adi"]);
    expect(result.recent).toBe(recent);
  });

  it("makes a different dialog path the open file and the newest recent path", () => {
    const recent = ["/logs/station.adi", "/logs/older.adi", "/logs/copy.adi"];
    const result = adifSaveSuccess({
      openPath: "/logs/station.adi",
      recent,
      chosenPath: "/logs/copy.adi",
      fromDialog: true,
      succeeded: true,
    });
    expect(result.openPath).toBe("/logs/copy.adi");
    expect(result.recent).toEqual(["/logs/copy.adi", "/logs/station.adi", "/logs/older.adi"]);
  });

  it("makes the first chosen path the open file and the newest recent path", () => {
    const recent = ["/logs/older.adi", "/logs/other.adi"];
    const result = adifSaveSuccess({
      openPath: null,
      recent,
      chosenPath: "/logs/new.adi",
      fromDialog: true,
      succeeded: true,
    });
    expect(result.openPath).toBe("/logs/new.adi");
    expect(result.recent).toEqual(["/logs/new.adi", "/logs/older.adi", "/logs/other.adi"]);
  });

  it("keeps at most eight recent paths with the chosen path first", () => {
    const recent = [
      "/logs/1.adi",
      "/logs/2.adi",
      "/logs/3.adi",
      "/logs/4.adi",
      "/logs/5.adi",
      "/logs/6.adi",
      "/logs/7.adi",
      "/logs/8.adi",
    ];
    const result = adifSaveSuccess({
      openPath: "/logs/1.adi",
      recent,
      chosenPath: "/logs/9.adi",
      fromDialog: true,
      succeeded: true,
    });
    expect(result.recent).toEqual([
      "/logs/9.adi",
      "/logs/1.adi",
      "/logs/2.adi",
      "/logs/3.adi",
      "/logs/4.adi",
      "/logs/5.adi",
      "/logs/6.adi",
      "/logs/7.adi",
    ]);
  });

  it("moves a path already in a full recent list to the front without dropping another", () => {
    const recent = [
      "/logs/1.adi",
      "/logs/2.adi",
      "/logs/3.adi",
      "/logs/4.adi",
      "/logs/5.adi",
      "/logs/6.adi",
      "/logs/7.adi",
      "/logs/8.adi",
    ];
    const result = adifSaveSuccess({
      openPath: "/logs/1.adi",
      recent,
      chosenPath: "/logs/8.adi",
      fromDialog: true,
      succeeded: true,
    });
    expect(result.openPath).toBe("/logs/8.adi");
    expect(result.recent).toEqual([
      "/logs/8.adi",
      "/logs/1.adi",
      "/logs/2.adi",
      "/logs/3.adi",
      "/logs/4.adi",
      "/logs/5.adi",
      "/logs/6.adi",
      "/logs/7.adi",
    ]);
  });
});
