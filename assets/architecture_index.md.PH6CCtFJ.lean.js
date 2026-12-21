import{_ as t,C as a,o as n,c as r,a2 as i,E as h}from"./chunks/framework.BBXLvvRa.js";const u=JSON.parse('{"title":"Architecture Overview","description":"","frontmatter":{},"headers":[],"relativePath":"architecture/index.md","filePath":"architecture/index.md","lastUpdated":1797865395000}'),o={name:"architecture/index.md"};function l(p,s,d,k,c,E){const e=a("Mermaid");return n(),r("div",null,[s[0]||(s[0]=i("",3)),h(e,{code:`sequenceDiagram
    participant Browser
    participant Site as Site Worker
    participant App as App Worker
    participant API as API Worker
    participant DB as Neon PostgreSQL

    Browser->>Site: GET /
    alt auth-hint cookie is 1
        Site->>App: service binding
        App-->>Site: SPA (dashboard)
    else otherwise
        Site-->>Browser: marketing page
    end

    Browser->>Site: GET /settings
    Site->>App: service binding
    App-->>Site: SPA assets

    Browser->>Site: POST /api/trpc/billing.subscription
    Site->>API: service binding
    API->>DB: Hyperdrive
    DB-->>API: query result
    API-->>Site: JSON response
    Site-->>Browser: JSON response`}),s[1]||(s[1]=i("",33))])}const y=t(o,[["render",l]]);export{u as __pageData,y as default};
