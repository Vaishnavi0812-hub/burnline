# Deploying a judge demo

Burnline runs as one container: the web app and the API together. You can deploy it on any container host or virtual machine you control.

## The rule this setup enforces

The GRID hackathon data, and everything built from it, **may be shown to judges but must not be public**. That covers objective setups, replays, formations, counter-setups and the setup section of briefs.

Burnline enforces this in three ways:

| Safeguard | What it does |
|---|---|
| **The image never contains GRID data** | `.dockerignore` excludes `data/grid`, `*.zst` and `*.jsonl`. You mount the output of `npm run grid:build` at run time, read-only. |
| **Access token** | With `BURNLINE_ACCESS_TOKEN` set (at least 12 characters), the GRID-derived API routes answer only to requests carrying the token. A judge enters the token once in the app; it is stored as an HttpOnly cookie holding the token's SHA-256, never the token itself. |
| **Fail closed** | On a non-loopback address with no token, the server refuses GRID-derived routes (HTTP 403). A misconfigured deploy shows nothing licensed. |

Everything built from public data stays open unless you choose otherwise: Leaguepedia teams, the Fearless planner, the draft forecast and the Fearless ledger. Set `BURNLINE_ACCESS_SCOPE=all` to put the whole app behind the token.

## Run it

```bash
npm run grid:build                       # once, on a machine with the GRID starter data
docker build -t burnline .
docker run -d -p 8787:8787 \
  -e BURNLINE_ACCESS_TOKEN="$(openssl rand -hex 16)" \
  -v "$PWD/data/grid:/app/data/grid:ro" \
  burnline
```

Then put HTTPS in front of it. Most hosts terminate TLS for you; the cookie is marked `Secure` when the request arrives over HTTPS.

| Variable | Default | Purpose |
|---|---|---|
| `BURNLINE_ACCESS_TOKEN` | (none) | Unlocks GRID-derived data, or everything when the scope is `all` |
| `BURNLINE_ACCESS_SCOPE` | `grid` | `grid` or `all` |
| `HOST` / `PORT` | `0.0.0.0` / `8787` in the image | Listen address |
| `ANTHROPIC_API_KEY` | (none) | Optional Claude-written briefs. Without it, a deterministic template writes them. |
| `BURNLINE_AI_MODEL` | `claude-opus-5-6` | Use `claude-opus-5-5` if your Anthropic organisation has zero data retention |

## Give judges access

Put the demo URL and the token in the Devpost submission's **testing instructions**, which only judges see. Don't put the token in the README or the video.

Don't push the image to a public registry with the data mounted inside it. The image itself holds no GRID data, but a container's volume does.

## After judging

The GRID data may not be used after the hackathon. Stop the container, then delete the mounted `data/grid` and the GRID starter clone.
