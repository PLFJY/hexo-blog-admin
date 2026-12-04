let lastEditRequestId = Date.now()

export function createMarkdownEditRequestId() {
  lastEditRequestId = Math.max(Date.now(), lastEditRequestId + 1)
  return lastEditRequestId
}
