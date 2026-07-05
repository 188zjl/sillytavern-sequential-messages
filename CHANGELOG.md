# Changelog

## 1.3.1

- Fixed the real follow-up trigger path.
- Tracks user-sent message events before starting the follow-up queue.
- Uses multiple AI completion signals (`MESSAGE_RECEIVED`, `CHARACTER_MESSAGE_RENDERED`, `GENERATION_ENDED`) and waits until the send button is idle.
- Sends queued follow-ups through SillyTavern's native `sendTextareaMessage()` path instead of relying only on button click behavior.

## 1.3.0

- Added card-based UI with clearer action buttons.
- Added `Enter` to jump to the next preset message.
- Preserved `Shift + Enter` for newlines.
- Fixed empty newly-created cards being removed immediately.
- Preserved the intended flow: user sends the first message manually; the extension sends only follow-up messages after AI replies.
