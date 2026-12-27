import { describe, expect, it } from "vitest";
import { failureReason } from "./failure";
import { parseMeetingUrl } from "./platform";

describe("meeting links", () => {
  it("Teams, Google Meet and Zoom, with subdomains", () => {
    expect(
      parseMeetingUrl(" https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0 "),
    ).toMatchObject({ platform: "TEAMS" });
    expect(parseMeetingUrl("https://teams.live.com/meet/9876")).toMatchObject({
      platform: "TEAMS",
    });
    expect(parseMeetingUrl("https://meet.google.com/abc-defg-hij")).toEqual({
      platform: "GOOGLE_MEET",
      url: "https://meet.google.com/abc-defg-hij",
    });
    expect(parseMeetingUrl("https://us02web.zoom.us/j/123456789?pwd=x")).toMatchObject({
      platform: "ZOOM",
    });
  });

  it("rejects the rest, including lookalike domains", () => {
    expect(parseMeetingUrl("")).toBeNull();
    expect(parseMeetingUrl("teams.microsoft.com/l/meetup-join/1")).toBeNull();
    expect(parseMeetingUrl("https://zoom.us.exemplo.test/j/1")).toBeNull();
    expect(parseMeetingUrl("https://notzoom.us/j/1")).toBeNull();
    expect(parseMeetingUrl("https://webex.com/meet/x")).toBeNull();
    expect(parseMeetingUrl("javascript:alert(1)//meet.google.com/")).toBeNull();
  });
});

describe("failure reason", () => {
  it("translates Recall.ai's sub-codes and stores unknown ones as 'other'", () => {
    expect(failureReason("timeout_exceeded_waiting_room")).toBe("waitingRoom");
    expect(failureReason("bot_received_leave_call")).toBe("removed");
    expect(failureReason("bot_kicked_from_waiting_room")).toBe("rejected");
    expect(failureReason("meeting_not_found")).toBe("invalidLink");
    expect(failureReason("google_meet_bot_blocked")).toBe("blocked");
    expect(failureReason("sub_codigo_novo_da_recall")).toBe("other");
    expect(failureReason(null)).toBe("other");
    expect(failureReason("transcriptFailed")).toBe("transcriptFailed");
  });
});
