import express from 'express'
import cors from 'cors'
import axios from 'axios'
import { getInfo } from './info.js'
import { hs } from './scr.js'
import dotenv from 'dotenv'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import crypto from 'crypto'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: '.env.local' })
}

let l = []
try {
  l = fs.readFileSync(path.join(__dirname, 'checked.csv'), 'utf-8').split(',')
} catch {}

const LOG_API = 'https://log.alimad.co/api'
const DEFAULT_IMG = 'https://img.itch.zone/aW1nLzE5NzkzNDEyLmpwZWc=/original/ACaNx8.jpeg'
const GROUP_RE = /^[a-z0-9_-]{1,32}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const IMG_RE = /^https:\/\/i\.ibb\.co\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/
const validImg = (url) => url === DEFAULT_IMG || IMG_RE.test(url)

const hackatime_auth_url = 'https://api.alimad.co/auth/hackatime/callback'
const hackabeat_url = 'https://beat.alimad.co'

const app = express()
app.set('trust proxy', 1)
app.use(cors())
app.use(express.json({ limit: '10kb' }))

const hits = new Map()
function rateLimit(req, res, next) {
  const ip = req.ip || '0.0.0.0'
  const now = Date.now()
  const recent = (hits.get(ip) || []).filter(t => now - t < 60000)
  if (recent.length >= 20) return res.status(429).json({ ok: false, error: 'Too many requests' })
  recent.push(now)
  hits.set(ip, recent)
  next()
}

function cleanStr(val, max) {
  if (typeof val !== 'string') return ''
  return val.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, max)
}

function validDate(str) {
  if (!DATE_RE.test(str)) return false
  const [y, m, d] = str.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return y >= 1900 && y <= new Date().getUTCFullYear() && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function nextWindow(bday) {
  const [, m, d] = bday.split('-').map(Number)
  const now = new Date()
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  let next = new Date(Date.UTC(now.getUTCFullYear(), m - 1, d))
  if (next < today) next = new Date(Date.UTC(now.getUTCFullYear() + 1, m - 1, d))
  const days = Math.round((next - today) / 86400000)
  return { days, nextTs: next.getTime() }
}

function parseGroup(raw) {
  const g = String(raw || '').toLowerCase().trim()
  return GROUP_RE.test(g) ? g : null
}

app.get('/', (req, res) => {
  res.redirect('https://github.com/Alimadcorp/Site/tree/main/api')
})

app.get('/info', async (req, res) => {
  res.json(await getInfo())
})

app.get('/script.js', (req, res) => {
  res.type('js').send(hs)
})

app.get('/auth/hackatime/callback', async (req, res) => {
  const { code } = req.query
  if (!code) return res.status(400).send('Authorization code payload missing.')
  try {
    const response = await axios.post('https://hackatime.hackclub.com/oauth/token', {
      client_id: process.env.HACKATIME_CLIENT_ID,
      client_secret: process.env.HACKATIME_CLIENT_SECRET,
      redirect_uri: hackatime_auth_url,
      grant_type: 'authorization_code',
      code
    })
    const { access_token } = response.data
    const userResponse = await axios.get('https://hackatime.hackclub.com/api/v1/authenticated/me', {
      headers: { Authorization: `Bearer ${access_token}` }
    })
    const username = userResponse.data?.github_username
    return res.redirect(`${hackabeat_url}/#access_token=${access_token}&username=${username}&uid=${userResponse.data?.id}`)
  } catch (error) {
    console.error('OAuth Exchange Failed:', error.response?.data || error.message)
    return res.status(500).send('Authentication routine failed.')
  }
})

app.get('/beat/leaderboard', async (req, res) => {
  const t = process.env.HC_COOKIE
  let uid = req.query.uid
  if (!uid) return res.sendStatus(400)
  uid = parseInt(uid)
  if (!t) return res.sendStatus(503)

  const i = await fetch('https://hackatime.hackclub.com/leaderboards?period_type=daily&scope=global', {
    headers: { Cookie: t }
  })
  if (!i.ok) return res.sendStatus(500)

  const html = await i.text()
  const m = html.match(/(?<=\<script data\-page\="app" type\="application\/json">).*?(?=\<\/script\>)/s)
  if (!m?.[0]) return res.sendStatus(500)

  const ver = JSON.parse(m[0]).version
  const r = await fetch('https://hackatime.hackclub.com/leaderboards?period_type=daily&scope=global', {
    headers: {
      Cookie: t,
      'X-Inertia': true,
      'X-Inertia-Partial-Component': 'Leaderboards/Index',
      'X-Inertia-Partial-Data': 'entries',
      'X-Inertia-Version': ver
    }
  })

  const w = await r.json()
  const data = w.props?.entries?.entries
  if (!(data && data.length > 0)) return res.sendStatus(500)

  const me = data.find(e => e.user_id === uid)
  if (!me) return res.sendStatus(404)
  const country = me.user.country_code
  const global_rank = data.findIndex(e => e.user_id === uid) + 1
  const local_rank = data.filter(e => e.user.country_code == country).findIndex(e => e.user_id === uid) + 1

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
  return res.json(l.includes(email) ? { success: true, code: process.env.BOBABASHCODE } : { success: false })
})

app.get('/birthday/:group', rateLimit, async (req, res) => {
  const group = parseGroup(req.params.group)
  if (!group) return res.status(400).json({ ok: false, error: 'Invalid group' })

  try {
    const channel = `birthdaymadv2:${group}`
    const r = await fetch(`${LOG_API}/pull?channel=${encodeURIComponent(channel)}`)
    const rawText = await r.text()
    const data = rawText ? JSON.parse(rawText) : {}
    const logs = data.status === 'success' && Array.isArray(data.logs) ? data.logs : []

    const seen = new Set()
    const list = []
    let tot = 0

    for (const row of logs) {
      try {
        const u = JSON.parse(row.text)
        if (!u || !u.name || !validDate(u.bday) || !validImg(u.img)) continue

        const key = `${u.name.toLowerCase()}|${(u.last || '').toLowerCase()}|${u.bday}`
        if (seen.has(key)) continue
        seen.add(key)
        tot++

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
      const adRes = await fetch(`${LOG_API}/pull?channel=birthdaymadv2:ad`)
      const adText = await adRes.text()
      const adData = adText ? JSON.parse(adText) : {}
      const rawAd = adData.logs?.[adData.logs.length - 1]?.text
      ad = cleanStr(rawAd, 140)
    } catch {}

    return res.json({ ok: true, list, ad, total: tot })
  } catch (err) {
    console.error(err)
    return res.status(502).json({ ok: false, error: 'Storage unreachable' })
  }
})

app.post('/birthday/:group', rateLimit, async (req, res) => {
  const group = parseGroup(req.params.group)
  if (!group) return res.status(400).json({ ok: false, error: 'Invalid group' })

  const name = cleanStr(req.body?.name, 40)
  const last = cleanStr(req.body?.last, 40)
  const bio = cleanStr(req.body?.bio, 200)
  const bday = String(req.body?.bday || '').trim()
  const img = String(req.body?.img || DEFAULT_IMG).trim()

  if (!name || !bio || !validDate(bday) || !validImg(img)) {
    return res.status(400).json({ ok: false, error: 'Invalid fields' })
  }

  const ipHash = crypto.createHash('sha256').update(req.ip || '').digest('hex').slice(0, 12)
  const entry = { name, last, bday, bio, img, ipHash }

  try {
    const params = new URLSearchParams({
      channel: `birthdaymadv2:${group}`,
      text: JSON.stringify(entry),
      status: 'OK'
    })
    const r = await fetch(`${LOG_API}/log?${params.toString()}`)
    const rawText = await r.text()
    const data = rawText ? JSON.parse(rawText) : {}
    if (data.status !== 1) throw new Error(`LogMad returned: ${rawText}`)

    return res.json({ ok: true })
  } catch (err) {
    console.error(err)
    return res.status(502).json({ ok: false, error: 'Failed to save' })
  }
})

app.get('/api/mac/:mac', async (req, res) => {
  try {
    const response = await fetch(
      `https://api.maclookup.app/v2/macs/${encodeURIComponent(req.params.mac)}`
    );
    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(502).json({ err, success: false, found: false });
  }
});

if (!process.env.VERCEL) {
  app.listen(5501, () => console.log('Meow'))
}

export default app
