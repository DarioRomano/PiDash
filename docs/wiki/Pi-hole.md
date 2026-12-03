## Pi-hole

If a [Pi-hole](https://pi-hole.net) keeps the adverts out of your home's
network, on this Pi or on another computer, PiDash shows its day on a page of
its own: what its web interface shows, readable from the sofa, and the one
thing done there most often, pausing it for a while.

![The Pi-hole's page](https://raw.githubusercontent.com/DarioRomano/PiDash/main/site/img/pihole.jpg)

### Setting it up

Pi-hole 6 or newer is needed (2025 and later; `pihole -up` updates an older
one). On the settings page, under **Home and guests, Pi-hole**:

- **Address**: the address you open Pi-hole's web interface with, with or
  without `/admin`. For a Pi-hole on this Pi it is `http://127.0.0.1`.
- **App password**: best an application password made for PiDash, in Pi-hole
  under **Settings, Web interface / API, Configure app password**. It works
  where Pi-hole asks for a code of 2-step verification, and can be withdrawn
  without changing your own password. Pi-hole's own password works too, and
  a Pi-hole that asks for none needs nothing here.
- **Show the most blocked domains and the busiest devices**: on by default.

**Test connection** says how many queries Pi-hole answered in the last 24
hours. Like every password in PiDash, this one is never shown again, and is
kept for that address only.

```toml
[pihole]
url = "http://127.0.0.1"
password = ""            # best an app password
insecure_tls = false     # true for an https:// address with Pi-hole's own certificate
hide_lists = false
```

### The page

**Pi-hole** in the app row says on its tile how much of the day was
blocked; OK opens the page:

- Whether it blocks right now, or is paused, and until when.
- The last 24 hours: queries, how many were blocked and what share, the
  devices that asked, and how many domains its block lists hold.
- The same 24 hours hour by hour: allowed queries in blue, blocked ones in
  orange on top.
- What was blocked most, and which devices asked most (unless left out).

**OK** pauses blocking for 5 minutes, 30 minutes, an hour, or until it is
switched on again; once paused, **OK** switches it on again. A website that
does not work with the adverts left out can be tried that way, and Pi-hole
switches itself back on when the time is up. **Back** closes the page.

The page asks Pi-hole again every ten seconds while it is open. PiDash keeps
one session with Pi-hole and ends it when it stops, as Pi-hole has room for
only so many.

### Who sees it

Which devices asked for which domains says a good deal about the people in a
home, and Pi-hole keeps it behind its password. PiDash shows it on the TV, to
whoever is in the room, and to no other device on the network: the page and
its switch answer the Pi itself only. If that is still more than you want on
the TV, leave the lists out; the numbers and the hours remain.
