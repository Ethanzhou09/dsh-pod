import { useEffect, useId, useRef, useState } from 'react'
import { drawGraph } from '../web/graph.js'
import { Action } from './common.jsx'

export function Graph({ members, posts, openMember, t }) {
  const diagram = useRef(null)
  const marker = useId().replace(/[^a-z\d_-]/gi, '')
  const [cursor, setCursor] = useState(null)
  const [playing, play] = useState(false)
  const count = Math.min(cursor ?? posts.length, posts.length)
  useEffect(() => {
    drawGraph(diagram.current, members, posts.slice(0, count), false, openMember, marker)
  }, [members, posts, count, openMember, marker])
  useEffect(() => {
    if (!playing) return
    if (count >= posts.length) {
      play(false)
      return
    }
    const timer = setTimeout(() => setCursor(count + 1), 650)
    return () => clearTimeout(timer)
  }, [count, playing, posts.length])
  const post = posts[count - 1]
  return (
    <section className="pod-graph">
      <div ref={diagram} />
      <div className="pod-playback">
        <Action
          disabled={!posts.length}
          onClick={() => {
            if (!playing && count === posts.length) setCursor(0)
            play(!playing)
          }}
        >
          {t(playing ? 'pause' : 'play')}
        </Action>
        <input
          type="range"
          min="0"
          max={posts.length}
          value={count}
          aria-label={t('replay')}
          onChange={(e) => {
            play(false)
            setCursor(Number(e.target.value))
          }}
        />
        <Action
          onClick={() => {
            play(false)
            setCursor(null)
          }}
        >
          {t('live')}
        </Action>
      </div>
      <p>
        {count} / {posts.length} ·{' '}
        {post ? post.from + ' → ' + (post.to.join(', ') || t('board')) : t('noHand')}
      </p>
      {post && <p>{post.text}</p>}
    </section>
  )
}
