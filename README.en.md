# YUM ToDo Creator

[简体中文](README.md)

Turn notices, chat screenshots, and schedules into Microsoft To Do tasks. Review titles, locations, deadlines, and source notes before adding tasks in a batch. The constellation shows up to five unfinished tasks ordered by deadline.

## Quick start

Use Node.js 22.17 or later. The project includes a uni-app web and Android client and a Node.js backend with built-in SQLite.

```sh
npm ci
npm run api
```

On the first launch, the terminal asks for a **provider, full API endpoint, vision model ID, API key, and Microsoft app client ID**. The key is entered without echo. Settings are saved to `todo.conf` in the project root and reused on future launches. Run `npm run configure` to change providers or rotate keys, then restart the backend.

In another terminal, run `npm run dev:h5` and open the URL it prints. The development server forwards `/api/` to local port 8787 by default. Open the **Nebula** control to connect Microsoft, then use **Create planet** to import material. Enable `server.requireLogin` when deploying publicly.

## Model providers

| Option | API |
| --- | --- |
| OpenAI, DeepSeek, Gemini | The provider's multimodal Chat Completions endpoint |
| Anthropic | Native Messages API |
| Custom | An OpenAI-compatible Chat Completions endpoint that accepts base64 data URLs in `image_url` |

Select a model that accepts images. The custom preset requests JSON in the prompt by default. Enable `model.jsonMode` if the server supports JSON mode. Services with other protocols, authentication schemes, or image transport need an adapter in [model.mjs](model.mjs) or a compatible gateway. Text and screenshots are sent to the configured provider. Provider limits on image formats and payload size still apply.

## Microsoft To Do setup

**Using someone else's hosted site** only requires signing in with your own Microsoft account and granting consent. The site shares the operator's app registration, and each user's tasks are written to their own To Do account. Visitors do not need to register an app or enter a client ID.

**Self-hosting** requires the operator to register a Microsoft Entra app once and enter its Application (client) ID in the setup wizard or under `microsoft.clientId` in `todo.conf`. Use your own app registration for an independent deployment.

1. To accept both personal Microsoft accounts and work or school accounts from other organizations, select **Accounts in any organizational directory and personal Microsoft accounts**. A single-tenant registration accepts users and guests in that tenant. Work or school account consent is also subject to organizational policies. [Microsoft supported account types](https://learn.microsoft.com/entra/identity-platform/v2-supported-account-types)
2. Enable public client flows and add the **delegated** Microsoft Graph permission `Tasks.ReadWrite`. Device-code sign-in requires no client secret.
3. Start the backend, then sign in and grant consent from the site's **Nebula** control. The backend refreshes access tokens and stores authorization in the SQLite file configured by `server.database`.

## Build and deploy

- **Web**: Run `npm run build:h5` and serve the contents of `dist/build/h5`.
- **Android**: Assign your own DCloud AppID in HBuilderX. Set build-time `VITE_API_BASE` to an HTTPS address reachable from the device, then package and sign in HBuilderX. `npm run build:app` compiles the app resources.
- **Backend**: Deploy `server.mjs`, `model.mjs`, and `config.mjs`. Run `node config.mjs` once in an interactive terminal, then start the service with `node server.mjs`. See [todo.conf.example](todo.conf.example). Optionally use `TODO_CONFIG_PATH` to point the service to a private config file. Restart after changing settings.
- **Reverse proxy**: Forward the site's `/api/` paths unchanged to `127.0.0.1:8787`. For public access, set `server.webOrigin` to the HTTPS web origin and enable `server.requireLogin`. Verify with `GET /api/health`.

`todo.conf` contains the API key in plaintext and the SQLite database contains authorization tokens. Keep both in a private directory outside the web root and out of Git. The service user needs read access to the config and write access to the database directory. Preserve both when upgrading.

Licensed under [MIT](LICENSE).
