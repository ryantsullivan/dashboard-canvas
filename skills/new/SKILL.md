---
name: new
description: Make a new dashboard and give the person its link. Use when the person types /dashboard-canvas:new.
argument-hint: '"<title>" | <path.dash>'
disable-model-invocation: true
---

# New dashboard

Arguments: `$ARGUMENTS`

1. A path that ends in `.dash` is where it goes. Otherwise take the arguments as its title, and make the path from
   the title: "Harbour shops" goes in `harbour-shops.dash`. Without arguments, do not ask: use `dashboard.dash`, or the next
   free name such as `dashboard-2.dash`, and leave the title out.
2. Call `new_dashboard`. If what they named is already there, open that with `open_dashboard` and say so.
3. Give the person the link.
