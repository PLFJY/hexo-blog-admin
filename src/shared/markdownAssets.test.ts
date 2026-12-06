import { describe, expect, it } from 'vitest'
import { findMarkdownImageReferences, removeMarkdownImageReferences, replaceMarkdownImagePaths } from './markdownAssets'

describe('Markdown image reference edits', () => {
  it('renames only matching Markdown and HTML image URLs', () => {
    const markdown = [
      '![photo](post/photo.png)',
      '<img alt="photo" src="post/photo.png">',
      '[link](post/photo.png)',
      'A sentence with post/photo.png.',
      '`![code](post/photo.png)`',
      '```md',
      '![example](post/photo.png)',
      '```',
    ].join('\n')

    expect(replaceMarkdownImagePaths(markdown, 'post/photo.png', 'post/renamed.png')).toBe([
      '![photo](post/renamed.png)',
      '<img alt="photo" src="post/renamed.png">',
      '[link](post/photo.png)',
      'A sentence with post/photo.png.',
      '`![code](post/photo.png)`',
      '```md',
      '![example](post/photo.png)',
      '```',
    ].join('\n'))
  })

  it('removes matching image nodes without deleting unrelated text or links', () => {
    const markdown = '![photo](post/photo.png)\n[link](post/photo.png)\n<img src="post/photo.png">\npost/photo.png'
    expect(removeMarkdownImageReferences(markdown, 'post/photo.png')).toBe('[link](post/photo.png)\npost/photo.png')
  })

  it('returns source ranges for undoable editor transactions', () => {
    const markdown = 'Before ![photo](post/photo.png) after'
    const [reference] = findMarkdownImageReferences(markdown)
    expect(reference).toMatchObject({ path: 'post/photo.png' })
    expect(markdown.slice(reference!.pathFrom, reference!.pathTo)).toBe(reference!.path)
  })
})
