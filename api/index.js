// a bunch of dynamic information about me which can be served on the go for saturating the websiet
// uses express.js
// author: Muhammad Ali

import express from 'express'
import cors from 'cors'
import axios from 'axios'
import { getInfo } from './info.js'
import { hs } from './scr.js'
import dotenv from 'dotenv'
import fs from 'fs'
import crypto from 'crypto'

// hehe

// birthday mad (https://github.com/Alimadcorp/birthday) related vars
const LOG_API = 'https://log.alimad.co/api'
const DEFAULT_IMG = 'https://img.itch.zone/aW1nLzE5NzkzNDEyLmpwZWc=/original/ACaNx8.jpeg'
const GROUP_RE = /^[a-z0-9_-]{1,32}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const IMG_RE = /^https:\/\/i\.ibb\.co\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/
const validImg = (url) => url === DEFAULT_IMG || IMG_RE.test(url)

const raw = fs.readFileSync('checked.csv', 'utf-8')
const l = raw.split(',')

if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: '.env.local' })
}

const hackatime_auth_url = 'https://api.alimad.co/auth/hackatime/callback'
const hackabeat_url = 'https://beat.alimad.co'

const app = express()
app.use(cors())
app.use(express.json({ limit: '10kb' }))
const port = 5501 // +1 coz ill run the static site on 5500

const hits = new Map()
function rateLimit (req, res, next) {
  const ip = req.ip || '0.0.0.0'
  const now = Date.now()
  const win = hits.get(ip) || []
  const recent = win.filter(t => now - t < 60000)
  if (recent.length >= 15)
    return res.status(429).json({ ok: false, error: 'Too many requests' })
  recent.push(now)
  hits.set(ip, recent)
  next()
}

// utilities
function cleanStr (val, max) {
  if (typeof val !== 'string') return ''
  return val
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, max)
}

function validDate (str) {
  if (!DATE_RE.test(str)) return false
  const [y, m, d] = str.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    y >= 1900 &&
    y <= new Date().getUTCFullYear() &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

function nextWindow (bday) {
  const [, m, d] = bday.split('-').map(Number)
  const now = new Date()
  const today = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  )
  let next = new Date(Date.UTC(now.getUTCFullYear(), m - 1, d))
  if (next < today)
    next = new Date(Date.UTC(now.getUTCFullYear() + 1, m - 1, d))
  const days = Math.round((next - today) / 86400000)
  return { days, nextTs: next.getTime() }
}

function parseGroup (raw) {
  const g = String(raw || '')
    .toLowerCase()
    .trim()
  return GROUP_RE.test(g) ? g : null
}

app.get('/', (req, res) => {
  res.redirect('https://github.com/Alimadcorp/Site/tree/main/api')
})

app.get('/info', async (req, res) => {
  res.json(await getInfo())
})

app.get('/script.js', async (req, res) => {
  res.type('js')
  res.send(hs)
})

// refer to hackabeat: https://github.com/Alimadcorp/Hackabeat
app.get('/auth/hackatime/callback', async (req, res) => {
  const { code } = req.query
  if (!code) {
    return res.status(400).send('Authorization code payload missing.')
  }
  try {
    const response = await axios.post(
      'https://hackatime.hackclub.com/oauth/token',
      {
        client_id: process.env.HACKATIME_CLIENT_ID,
        client_secret: process.env.HACKATIME_CLIENT_SECRET,
        redirect_uri: hackatime_auth_url,
        grant_type: 'authorization_code',
        code: code
      }
    )

    const { access_token } = response.data

    const userResponse = await axios.get(
      'https://hackatime.hackclub.com/api/v1/authenticated/me',
      {
        headers: { Authorization: `Bearer ${access_token}` }
      }
    )

    const username = userResponse.data?.github_username //  yup we got the username
    return res.redirect(
      `${hackabeat_url}/#access_token=${access_token}&username=${username}&uid=${userResponse.data?.id}`
    )
  } catch (error) {
    console.error(
      'OAuth Exchange Failed:',
      error.response?.data || error.message
    )
    return res.status(500).send('Authentication routine failed.')
  }
})

app.get('/beat/leaderboard', async (req, res) => {
  const t = process.env.HC_COOKIE
  let uid = req.query.uid
  if (!uid) return res.sendStatus(400)
  uid = parseInt(uid)
  if (!t) return res.sendStatus(503)

  const i = await fetch(
    'https://hackatime.hackclub.com/leaderboards?period_type=daily&scope=global',
    {
      headers: { Cookie: t }
    }
  )

  if (!i.ok) {
    console.error(i.status)
    return res.sendStatus(500)
  }

  const html = await i.text()
  const m = html.match(
    /(?<=\<script data\-page\="app" type\="application\/json">).*?(?=\<\/script\>)/s
  )
  const match = m ? m[0] : null

  if (!match) {
    return res.sendStatus(500)
  }

  const ver = JSON.parse(match).version
  const r = await fetch(
    'https://hackatime.hackclub.com/leaderboards?period_type=daily&scope=global',
    {
      headers: {
        Cookie: t,
        'X-Inertia': true,
        'X-Inertia-Partial-Component': 'Leaderboards/Index',
        'X-Inertia-Partial-Data': 'entries',
        'X-Inertia-Version': ver
      }
    }
  )

  const w = await r.json()
  const data = w.props?.entries?.entries
  if (!(data && data.length > 0)) return res.sendStatus(500)

  // data is in format:
  /* 
        [
            {
                user_id: Int,
                total_seconds: Int,
                streak_count: Int,
                is_current_user: Bool,
                user: Object { display_name, avatar_url, profile_path, verified: Bool, country_code, red: Bool },
                active_project: Object { name, repo_url }
            }
        ]
    */

  let global_rank, local_rank, country, response
  const me = data.find(e => e.user_id === uid)
  country = me.user.country_code

  global_rank = data.findIndex(e => e.user_id === uid) + 1
  local_rank =
    data
      .filter(e => e.user.country_code == country)
      .findIndex(e => e.user_id === uid) + 1

  return res.json({
    name: me.user.display_name,
    pfp: me.user.avatar_url,
    link: 'https://hackatime.hackclub.com' + me.user.profile_path,
    local_rank,
    global_rank
  })
})

app.get('/bash/:id', (req, res) => {
  const email = req.params.id
  if (l.includes(email)) {
    return res.json({
      success: true,
      code: process.env.BOBABASHCODE
    })
  } else {
    return res.json({
      success: false
    })
  }
})

app.get('/birthday/:group', rateLimit, async (req, res) => {
  const group = parseGroup(req.params.group)
  if (!group) return res.status(400).json({ ok: false, error: 'Invalid group' })

  try {
    const channel = `birthdaymad:${group}`
    const r = await fetch(
      `${LOG_API}/pull?channel=${encodeURIComponent(channel)}`
    )
    const data = await r.json()
    const logs =
      data.status === 'success' && Array.isArray(data.logs) ? data.logs : []

    const seen = new Set()
    const list = []

    for (const row of logs) {
      try {
        const u = JSON.parse(row.text)
        if (!u || !u.name || !validDate(u.bday) || !IMG_RE.test(u.img)) continue

        const key = `${u.name.toLowerCase()}|${(u.last || '').toLowerCase()}|${
          u.bday
        }`
        if (seen.has(key)) continue
        seen.add(key)

        const { days, nextTs } = nextWindow(u.bday)
        if (days >= 0 && days <= 7) {
          list.push({
            name: cleanStr(u.name, 40),
            last: cleanStr(u.last, 40),
            bday: u.bday,
            bio: cleanStr(u.bio, 200),
            img: u.img,
            days,
            nextTs
          })
        }
      } catch {}
    }

    list.sort((a, b) => a.days - b.days)

    let ad = ''
    try {
      const adRes = await fetch(`${LOG_API}/pull?channel=birthdaymad:ad`)
      const adData = await adRes.json()
      const rawAd = adData.logs?.[adData.logs.length - 1]?.text
      ad = cleanStr(rawAd, 140)
    } catch {}

    res.json({ ok: true, list, ad })
  } catch {
    res.status(502).json({ ok: false, error: 'Storage unreachable' })
  }
})

app.post('/birthday/:group', rateLimit, async (req, res) => {
  const group = parseGroup(req.params.group)
  if (!group) return res.status(400).json({ ok: false, error: 'Invalid group' })

  const name = cleanStr(req.body.name, 40)
  const last = cleanStr(req.body.last, 40)
  const bio = cleanStr(req.body.bio, 200)
  const bday = String(req.body.bday || '').trim()
  const img = String(req.body.img || '').trim()

  if (!name || !bio || !validDate(bday) || !IMG_RE.test(img)) {
    return res.status(400).json({ ok: false, error: 'Invalid fields' })
  }

  const ipHash = crypto
    .createHash('sha256')
    .update(req.ip || '')
    .digest('hex')
    .slice(0, 12)
  const entry = { name, last, bday, bio, img, ipHash }

  try {
    const params = new URLSearchParams({
      channel: `birthdaymad:${group}`,
      text: JSON.stringify(entry),
      status: 'OK'
    })
    const r = await fetch(`${LOG_API}/log?${params.toString()}`)
    const data = await r.json()
    if (data.status !== 1) throw new Error()

    res.json({ ok: true })
  } catch {
    res.status(502).json({ ok: false, error: 'Failed to save' })
  }
})

app.listen(port, () => {
  console.log('Meow')
})

// aint so empty no more
