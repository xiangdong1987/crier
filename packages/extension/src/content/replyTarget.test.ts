import { beforeEach, describe, expect, it } from 'vitest'
import { fillReplyHere, readStatusPost, trackContextTarget } from './replyTarget'

const POST = `
<main>
  <article data-testid="tweet" id="outer">
    <a href="/bob"><span>Bob</span></a>
    <a href="/bob/status/111"><time datetime="2026-12-17T10:00:00Z">1h</time></a>
    <div data-testid="tweetText" id="text">CI took <b>two hours</b> again</div>
    <div role="link">
      <article data-testid="tweet" id="quoted">
        <a href="/carol/status/222"><time datetime="2026-12-16T10:00:00Z">1d</time></a>
        <div data-testid="tweetText">quoted text</div>
      </article>
    </div>
    <a href="/bob/status/111/analytics">stats</a>
  </article>
  <article data-testid="tweet" id="empty"><a href="/dan/status/333"><time>2h</time></a></article>
  <div id="outside">sidebar</div>
</main>`

function rightClick(el: Element) {
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
}

describe('trackContextTarget', () => {
  let read: ReturnType<typeof trackContextTarget>
  beforeEach(() => {
    document.body.innerHTML = POST
    read = trackContextTarget(document)
  })

  it('reads the right-clicked post: its own link, author and text', () => {
    rightClick(document.querySelector('#text b')!)
    expect(read()).toEqual({ sourceUrl: 'https://x.com/bob/status/111', author: 'bob', text: 'CI took two hours again' })
  })

  it('reads a quoted post when that is what was right-clicked', () => {
    rightClick(document.querySelector('#quoted [data-testid="tweetText"]')!)
    expect(read()).toEqual({ sourceUrl: 'https://x.com/carol/status/222', author: 'carol', text: 'quoted text' })
  })

  it('returns null outside a post, or for a post without text', () => {
    rightClick(document.querySelector('#outside')!)
    expect(read()).toBeNull()
    rightClick(document.querySelector('#empty')!)
    expect(read()).toBeNull()
  })

  it('reads a post X auto-translated: text without lang, name in a link, and the "translated from" label', () => {
    document.body.innerHTML = `
      <article id="tr">
        <a href="/motty"><div dir="auto">Motty@indie</div></a>
        <a href="/motty/status/444"><time>3:41</time></a>
        <button aria-label="More" type="button"><span>…</span></button>
        <div><span></span><span>翻译自 日语</span><button type="button"><span>显示原文</span></button></div>
        <div><div dir="auto"><span>Indie dev is too fun to play other games.</span></div></div>
        <div><button type="button"><span>显示更多</span></button></div>
      </article>`
    rightClick(document.querySelector('#tr div[dir] span')!)
    expect(read()).toEqual({ sourceUrl: 'https://x.com/motty/status/444', author: 'motty',
      text: 'Indie dev is too fun to play other games.', translatedFrom: '翻译自 日语' })
  })

  it('sends no label for a post shown in its own language', () => {
    document.body.innerHTML = `
      <article id="orig">
        <a href="/motty/status/444"><time>3:41</time></a>
        <div><span></span><span>Translated from Japanese</span><button type="button">Show translation</button></div>
        <div lang="ja" dir="auto">インディー開発</div>
      </article>`
    rightClick(document.querySelector('#orig [lang]')!)
    expect(read()).toEqual({ sourceUrl: 'https://x.com/motty/status/444', author: 'motty', text: 'インディー開発' })
  })

  it('returns null before any right-click', () => {
    expect(read()).toBeNull()
  })

  it('reads the newer X layout: no data-testid or <time>, text marked by lang', () => {
    document.body.innerHTML = `
      <article role="article" id="new">
        <a href="/eve"><img alt="" data-post-avatar></a>
        <a href="/eve">Eve</a><a href="/eve">@eve</a>
        <a href="/eve/status/555">2h</a>
        <div lang="en" dir="auto" id="body">Shipping on Fridays is fine actually</div>
        <a href="/eve/status/555/photo/1"><img alt=""></a>
      </article>
      <article role="article" id="ad"><a href="/brand">Brand</a><div lang="en" dir="auto">Buy now</div></article>`
    read = trackContextTarget(document)
    rightClick(document.querySelector('#body')!)
    expect(read()).toEqual({ sourceUrl: 'https://x.com/eve/status/555', author: 'eve', text: 'Shipping on Fridays is fine actually' })
    rightClick(document.querySelector('#ad div')!)
    expect(read()).toBeNull()
  })
})

describe('counts for an analysis', () => {
  const STATS = `
    <article id="a">
      <a href="/SpaceX/status/2134363928826159404">7h</a>
      <div lang="en" dir="auto">Starship moving to the pad</div>
      <div role="group" aria-label="视频"></div>
      <div role="group" aria-label="479 条回复、1801 转帖、14143 次点赞、1636540 次观看"></div>
      <div role="link"><article id="q"><a href="/q/status/9">1d</a><div lang="en" dir="auto">quoted</div>
        <div role="group" aria-label="1 reply, 2 likes"></div></article></div>
    </article>
    <article id="b"><a href="/sam/status/777">1h</a><div lang="en" dir="auto">a reply</div></article>`

  it('adds the counts X shows only when asked', () => {
    document.body.innerHTML = STATS
    const read = trackContextTarget(document)
    rightClick(document.querySelector('#a [lang]')!)
    expect(read()).not.toHaveProperty('stats')
    expect(read(true)).toMatchObject({ author: 'SpaceX', text: 'Starship moving to the pad', stats: '479 条回复、1801 转帖、14143 次点赞、1636540 次观看' })
  })

  it('reads the post with a given id on its page, with its counts', () => {
    document.body.innerHTML = STATS
    expect(readStatusPost(document, '2134363928826159404')).toEqual({
      sourceUrl: 'https://x.com/SpaceX/status/2134363928826159404', author: 'SpaceX', text: 'Starship moving to the pad',
      stats: '479 条回复、1801 转帖、14143 次点赞、1636540 次观看',
    })
    expect(readStatusPost(document, '777')).toEqual({ sourceUrl: 'https://x.com/sam/status/777', author: 'sam', text: 'a reply' })
    expect(readStatusPost(document, '9')).toBeNull()
    expect(readStatusPost(document, '404')).toBeNull()
  })
})

describe('fillReplyHere', () => {
  const PAGE = 'https://x.com/eve/status/555'
  beforeEach(() => {
    document.body.innerHTML = `
      <article id="main"><a href="/eve/status/555">2h</a><div lang="en" dir="auto">post</div><textarea id="box"></textarea></article>
      <article id="other"><a href="/sam/status/777">1h</a><div lang="en" dir="auto">a reply</div></article>`
  })
  const box = () => document.querySelector<HTMLTextAreaElement>('#box')!

  it("fills the post's own empty reply box and fires input", () => {
    let inputs = 0
    box().addEventListener('input', () => inputs++)
    expect(fillReplyHere(document, PAGE, 'https://x.com/eve/status/555', 'Nice')).toBe(true)
    expect(box().value).toBe('Nice')
    expect(inputs).toBe(1)
  })

  it('does nothing on another page, for another post, or over text the human typed', () => {
    expect(fillReplyHere(document, 'https://x.com/home', 'https://x.com/eve/status/555', 'x')).toBe(false)
    expect(fillReplyHere(document, 'https://x.com/sam/status/777', 'https://x.com/sam/status/777', 'x')).toBe(false)
    box().value = 'mine'
    expect(fillReplyHere(document, PAGE, 'https://x.com/eve/status/555', 'x')).toBe(false)
    expect(box().value).toBe('mine')
  })
})
