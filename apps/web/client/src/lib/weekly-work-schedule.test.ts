import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { emptyWorkWeek, parseWorkSchedule, readWorkSchedule, sameWorkSchedule } from "./weekly-work-schedule";
import { emptyPersonForm, initialPersonEditSession, personEditSessionReducer } from "./person-edit-session";

describe("weekly work schedule editor", () => {
  it("distinguishes unconfigured, unavailable and explicit rest days", () => {
    expect(readWorkSchedule(null)).toBeNull();
    expect(readWorkSchedule(undefined)).toBeUndefined();
    expect(readWorkSchedule({version: 1, days: []})).toBeUndefined();
    expect(parseWorkSchedule(undefined).ok).toBe(false);
    expect(parseWorkSchedule(null)).toEqual({ok:true,value:null,minutes:0});
    const result = parseWorkSchedule(emptyWorkWeek());
    expect(result.ok && result.value?.days).toHaveLength(7);
    expect(result.ok && result.minutes).toBe(0);
  });
  it("calculates planned minutes and supports 24:00 at the end of a day", () => {
    const week = emptyWorkWeek();
    week[0].intervals = [{start:"13:00",end:"17:00"},{start:"08:00",end:"12:00"}];
    week[6].intervals = [{start:"23:00",end:"24:00"}];
    const result = parseWorkSchedule(week);
    expect(result.ok && result.minutes).toBe(540);
    expect(result.ok && result.value?.days[0].intervals[0]).toEqual({startMinute:480,endMinute:720});
    expect(result.ok && readWorkSchedule(result.value)?.[6].intervals[0].end).toBe("24:00");
  });
  it.each([
    { periods: [{start:"",end:""}] },
    { periods: [{start:"08:60",end:"12:00"}] },
    { periods: [{start:"24:00",end:"24:00"}] },
    { periods: [{start:"22:00",end:"02:00"}] },
    { periods: [{start:"08:00",end:"12:00"},{start:"11:59",end:"13:00"}] },
  ])("rejects incomplete, invalid or overlapping intervals $periods", ({ periods }) => {
    const week = emptyWorkWeek();
    week[0].intervals = periods;
    expect(parseWorkSchedule(week).ok).toBe(false);
  });
  it("preserves local schedule draft and version on refetch, resets only explicitly", () => {
    const first = {id:"person",version:"v1",values:{...emptyPersonForm,weeklyWorkSchedule:null}};
    const loaded = personEditSessionReducer(initialPersonEditSession,{type:"received",...first});
    const draft = emptyWorkWeek();
    draft[0].intervals = [{start:"08:00",end:"12:00"}];
    const edited = personEditSessionReducer(loaded,{type:"edit",values:{weeklyWorkSchedule:draft}});
    const refreshed = personEditSessionReducer(edited,{type:"received",...first,version:"v2"});
    expect(refreshed.version).toBe("v1");
    expect(sameWorkSchedule(refreshed.values.weeklyWorkSchedule,draft)).toBe(true);
    expect(personEditSessionReducer(refreshed,{type:"discard"}).values.weeklyWorkSchedule).toBeNull();
    expect(personEditSessionReducer(refreshed,{type:"reload",...first,version:"v2"}).values.weeklyWorkSchedule).toBeNull();
  });
  it("wires the existing versioned mutation and agenda permission boundary", () => {
    const modal = readFileSync(new URL("../components/EditPersonModal.tsx",import.meta.url),"utf8");
    const agenda = readFileSync(new URL("../pages/AppointmentsPage.tsx",import.meta.url),"utf8");
    expect(modal).toContain("expectedUpdatedAt: session.version");
    expect(modal).toContain("scheduleOnly");
    expect(modal).toContain("weeklyWorkSchedule: parsed.value");
    expect(modal).toContain("updatePerson.mutate({ id: personId, expectedUpdatedAt: session.version, ...schedulePatch });");
    expect(modal).toContain("useFormDiscardGuard");
    expect(agenda).toContain("showTeamPanel && canReadTeamSummary && schedulePersonId");
  });
});
