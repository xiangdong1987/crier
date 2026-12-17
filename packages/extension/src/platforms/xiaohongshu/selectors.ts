export const XHS_SELECTORS = {
  titleInput: '.edit-container input[placeholder*="标题"]',
  // Scoped to the final editor: the 文字配图 card editor is also a tiptap ProseMirror.
  bodyEditor: '.edit-container .tiptap.ProseMirror[contenteditable="true"]',
  uploadInput: 'input.upload-input[type="file"]',
  textCardButton: 'button.text2image-button',
  cardEditor: '.text-editor-container .tiptap.ProseMirror[contenteditable="true"]',
  generateButton: '.edit-text-button',
}
/** The 预览图片 step's button; matched by its text since its classes are generic. */
export const XHS_NEXT_TEXT = '下一步'
