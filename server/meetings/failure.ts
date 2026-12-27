// Reason for "Failed", from Recall.ai's sub-code (docs.recall.ai, "Sub codes"). Recall.ai may add
// new sub-codes: unknown ones become "other". The texts are in Shell.notifications.reasons.* (PT
// and EN).

export const FAILURE_REASONS = [
  "removed",
  "waitingRoom",
  "rejected",
  "invalidLink",
  "notStarted",
  "ended",
  "blocked",
  "recordingDenied",
  "noRecording",
  "transcriptFailed",
  "other",
] as const;

export type FailureReason = (typeof FAILURE_REASONS)[number];

const BY_SUB_CODE: Record<string, FailureReason> = {
  // Removed by someone in the company before recording: not a failure to report.
  bot_received_leave_call: "removed",
  timeout_exceeded_waiting_room: "waitingRoom",
  call_ended_by_platform_waiting_room_timeout: "waitingRoom",
  bot_kicked_from_waiting_room: "rejected",
  meeting_not_found: "invalidLink",
  meeting_link_invalid: "invalidLink",
  meeting_link_expired: "invalidLink",
  meeting_not_started: "notStarted",
  meeting_ended: "ended",
  meeting_not_accessible: "blocked",
  zoom_meeting_not_accessible: "blocked",
  zoom_bot_blocked: "blocked",
  google_meet_bot_blocked: "blocked",
  google_meet_knocking_disabled: "blocked",
  google_meet_organisation_restricted: "blocked",
  meeting_locked: "blocked",
  meeting_full: "blocked",
  meeting_password_incorrect: "blocked",
  meeting_requires_registration: "blocked",
  zoom_registration_required: "blocked",
  meeting_requires_sign_in: "blocked",
  zoom_authorized_participants_only: "blocked",
  timeout_exceeded_recording_permission_denied: "recordingDenied",
};

export function failureReason(subCode: string | null | undefined): FailureReason {
  if (!subCode) return "other";
  if (subCode in BY_SUB_CODE) return BY_SUB_CODE[subCode]!;
  return (FAILURE_REASONS as readonly string[]).includes(subCode)
    ? (subCode as FailureReason)
    : "other";
}
