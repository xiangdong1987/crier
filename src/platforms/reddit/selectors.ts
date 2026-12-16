export const REDDIT_SELECTORS = {
  titleInput: 'textarea[name="title"], input[name="title"]',
  bodyEditor: 'shreddit-composer [contenteditable="true"], [slot="rte"] [contenteditable="true"]',
  replyEditor: 'shreddit-comment-composer [contenteditable="true"], comment-composer-host [contenteditable="true"]',
  currentUser: 'header a[href^="/user/"]',
  comment: 'shreddit-comment[permalink]',
  commentText: '[slot="comment"]',
}
