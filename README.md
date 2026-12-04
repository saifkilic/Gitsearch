# GitSearch — Developer Discovery

A quiet, fast web app for discovering GitHub developers and repositories. Search any
username or keyword, open the person behind an account, browse matching repositories,
compare two developers side by side, and keep a local shortlist of the ones worth
remembering. No sign-in, no tracking.

![GitSearch home](GitSearch/assets/preview.png)

## Features

- **Combined search.** One query returns both matching GitHub profiles and repositories
  whose name or description matches.
- **Profiles.** Avatar, bio, location, company, join date, follower and repository counts,
  plus the most recently updated repositories.
- **Repositories.** Name, owner, description, language, stars and forks, opening on GitHub.
- **Side-by-side comparison.** Followers and public repository counts for two developers.
- **Shortlist.** Bookmark developers; everything stays on this device.
- **Trending.** Discover developers behind high-traction repositories.
- **Resilient.** Works without the optional motion libraries, handles missing storage,
  rate limits, 404s and network errors with clear messages and a retry action.
- **Responsive.** Optimized from wide displays to phones.

![Search results](GitSearch/assets/results.png)

## Tech stack

- **Frontend:** Semantic HTML5
- **Styles:** Modern CSS3 with custom properties and responsive media queries
- **Logic:** Vanilla JavaScript (ES6+), reactive state management
- **Data:** Public GitHub REST API
- **Motion:** Optional GSAP and Lenis (smooth scrolling, entrance animations)

## Project structure

```text
├── GitSearch/
│   ├── index.html   # Application shell and views
│   ├── style.css    # White, minimal design system
│   ├── script.js    # State, API handlers and rendering
│   └── assets/      # Screenshots used in this README
└── README.md
```

## Run locally

```bash
cd GitSearch
python -m http.server 8123
```

Then open http://127.0.0.1:8123/index.html.

## License

This project is open source and available under the MIT License.
