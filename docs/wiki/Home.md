# ProductionLine (`mogra`) Wiki

ProductionLine turns GitHub Issues into shipped, verified software. A product lives in its own repository (a *spoke*) and calls one reusable workflow from the control plane, [`rajeevkannav/ProductionLine`](https://github.com/rajeevkannav/ProductionLine). Every issue then goes through the same line: route → build → independent verify → merge → deploy → next issue.

This wiki holds the detailed, per-product guides. Anything that must match a release (the workflow caller, `.mogra.yaml` templates, the setup prompts) lives in the repository at that release's tag.

## Pick your delivery

| Delivery | Use it for | Tag | Guide |
| :--- | :--- | :--- | :--- |
| Pages SPA | Static single-page apps on GitHub Pages | `mogra.yml@v0.4.0-pages-spa` | [[Delivery: Pages SPA|Delivery-Pages-SPA]] |
| Rails | One Rails 8 app grown issue by issue, on Railway + Neon or Render | `mogra.yml@v0.4.0-rails` | [[Delivery: Rails|Delivery-Rails]] |
| Rails + Hotwire Native | The Rails app plus Android and iOS clients | `mogra.yml@v0.4.0-rails-native` | [[Delivery: Rails|Delivery-Rails#mobile-clients-rails-native]] |

Every spoke calls the same file, `.github/workflows/mogra.yml`; the tag picks the release and the delivery. Each delivery's pipeline holds only its own jobs, so a static web app never shows Rails or mobile jobs.

## Fastest way to onboard

Open the product repository in Claude Code, paste the setup prompt for your delivery, and answer its questions:

- [setup/pages-spa.md](https://github.com/rajeevkannav/ProductionLine/blob/main/setup/pages-spa.md)
- [setup/rails.md](https://github.com/rajeevkannav/ProductionLine/blob/main/setup/rails.md)

## More

- [[How the Line Works|How-the-Line-Works]]: jobs, labels, local vs cloud builds, sub-issue chains
- [[Writing Issues|Writing-Issues]]: sizing issues, Files lists, what the line will not do, documenting your product
- [[Security Baseline|Security-Baseline]]: the security rules to put in every product issue's acceptance criteria
- [[Releases and Upgrades|Releases-and-Upgrades]]: tags, upgrading a product, cutting a release
- [[Troubleshooting]]: the errors people actually hit
