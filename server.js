'use strict';

const express = require('express');
const https   = require('https');
const path    = require('path');
const fs      = require('fs');
const GtfsRT  = require('gtfs-realtime-bindings');

const app      = express();
const PORT     = process.env.PORT || 3000;
const API_KEY  = process.env.MTA_API_KEY || '';
const ALL_STOPS = JSON.parse(fs.readFileSync(path.join(__dirname, 'stops-data.json'), 'utf8'));

const FEEDS = [
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs',      label: '1 2 3 4 5 6 7 GS' },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-ace',  label: 'A C E H'          },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-bdfm', label: 'B D F M FS'       },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-g',    label: 'G'                },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-jz',   label: 'J Z'              },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-l',    label: 'L'                },
  { url: 'https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/nyct%2Fgtfs-nqrw', label: 'N Q R W'          },
];

const FEED_FOR_ROUTE = {
  '1': FEEDS[0].url, '2': FEEDS[0].url, '3': FEEDS[0].url, '4': FEEDS[0].url,
  '5': FEEDS[0].url, '6': FEEDS[0].url, '7': FEEDS[0].url, 'GS': FEEDS[0].url,
  'A': FEEDS[1].url, 'C': FEEDS[1].url, 'E': FEEDS[1].url, 'H': FEEDS[1].url,
  'B': FEEDS[2].url, 'D': FEEDS[2].url, 'F': FEEDS[2].url, 'M': FEEDS[2].url, 'FS': FEEDS[2].url,
  'G': FEEDS[3].url,
  'J': FEEDS[4].url, 'Z': FEEDS[4].url,
  'L': FEEDS[5].url,
  'N': FEEDS[6].url, 'Q': FEEDS[6].url, 'R': FEEDS[6].url, 'W': FEEDS[6].url,
};

function downloadFeed(url, headers) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const req = https.get({ hostname: parsedUrl.hostname, path: parsedUrl.pathname + parsedUrl.search, headers }, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`MTA status ${res.statusCode}`));
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('Timed out')); });
  });
}

function decodeFeed(buffer) {
  return GtfsRT.transit_realtime.FeedMessage.decode(new Uint8Array(buffer));
}

app.use(express.static(path.join(__dirname)));

app.get('/api/trains', async (req, res) => {
  const headers = API_KEY ? { 'x-api-key': API_KEY } : {};
  const results = await Promise.allSettled(FEEDS.map(f => downloadFeed(f.url, headers)));
  const trains  = [];

  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 'rejected') { console.error(`Feed failed (${FEEDS[i].label})`); continue; }
    const decoded = decodeFeed(results[i].value);
    for (const entity of decoded.entity) {
      const v = entity.vehicle;
      if (!v?.trip?.routeId) continue;
      const stopId = v.stopId || null;
      trains.push({
        routeId:       v.trip.routeId,
        stopId,
        stopIdBase:    stopId ? stopId.replace(/[NS]$/, '') : null,
        currentStatus: v.currentStatus != null ? Number(v.currentStatus) : 2,
      });
    }
  }

  res.json({ trains, fetchedAt: Date.now() });
});

app.get('/api/stops', (req, res) => {
  const route = (req.query.route || '').toUpperCase();
  const stops = ALL_STOPS[route];
  if (!stops) return res.status(404).json({ error: `Unknown route "${route}"` });
  res.json({ route, stops });
});

app.get('/api/arrivals', async (req, res) => {
  const route     = (req.query.route     || '').toUpperCase();
  const stopId    = (req.query.stopId    || '').toUpperCase();
  const direction = (req.query.direction || '').toUpperCase();
  const feedUrl   = FEED_FOR_ROUTE[route];

  if (!route || !stopId || !direction || !feedUrl) {
    return res.status(400).json({ error: 'Missing or unknown route, stopId, or direction' });
  }

  const fullStopId   = stopId + direction;
  const nowInSeconds = Math.floor(Date.now() / 1000);
  const headers      = API_KEY ? { 'x-api-key': API_KEY } : {};

  try {
    const feed     = decodeFeed(await downloadFeed(feedUrl, headers));
    const minutes  = [];

    for (const entity of feed.entity) {
      const tu = entity.tripUpdate;
      if (!tu?.trip?.routeId || tu.trip.routeId !== route) continue;
      const match = (tu.stopTimeUpdate || []).find(s => s.stopId === fullStopId);
      if (!match) continue;
      const rawTime = match.arrival?.time ?? match.departure?.time ?? null;
      if (!rawTime) continue;
      const minsAway = Math.round((Number(rawTime) - nowInSeconds) / 60);
      if (minsAway >= 0) minutes.push(minsAway);
    }

    minutes.sort((a, b) => a - b);
    res.json({ route, stopId, direction, arrivals: minutes.slice(0, 2) });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚇  http://localhost:${PORT}\n`);
  FEEDS.forEach(f => console.log(`  · ${f.label}`));
});
