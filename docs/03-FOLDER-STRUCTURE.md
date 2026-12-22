# Proposed monorepo — logical directory map

This is not the actual checkout. Reuse existing folders and routes. Do not move completed apps solely to conform to this map. Existing project languages prevail; avoid adding .mjs. Use .js/.jsx in JS projects.

```text
menvilo/
├── apps/
│   ├── marketing-web/src/
│   │   ├── pages/{home,features,pricing,demo,contact}/
│   │   └── components/
│   ├── customer-web/src/
│   │   ├── pages/{restaurant-menu,table-qr,cart-checkout,takeaway,table-assistance,order-status,receipt}/
│   │   └── components/
│   ├── restaurant-management/src/
│   │   ├── auth/
│   │   ├── owner/{dashboard,orders,menu,floors-tables-qr,stock-inventory,billing,expenses,bookings,crm-loyalty,reports,voids-cancellations,staff-roles,subscription,settings}/
│   │   ├── manager/{dashboard,orders,tables,approvals,staff}/
│   │   ├── waiter/{dashboard,tables,orders,rounds,assistance}/
│   │   ├── cashier/{dashboard,counter-orders,pickup,billing,receipts}/
│   │   └── shared/
│   ├── kitchen-display/src/{kot,kds,stations,preparation-timers,alerts,printing}/
│   └── platform-owner/
│       ├── src/pages/{overview,invitations,restaurants,default-menu,pricing-plans,feature-access,subscriptions,addons-trials,autopay,billing-finance,account-security,notifications-support,reports-audit,usage-limits,integrations,data-management}/
│       ├── src/{layouts,components,hooks,services,routes,styles}/
│       └── api/                  # authenticated server BFF
├── workers/api/
│   ├── src/{middleware,auth,routes,services,repositories,entitlements,payments,webhooks,realtime,jobs}/
│   ├── src/index.js
│   ├── migrations/               # D1 SQL
│   └── wrangler.toml             # existing D1/R2 bindings
├── packages/{shared-ui,shared-api-client,validation,permissions,feature-catalog}/
├── tests/{unit,integration,e2e}/
│   └── e2e/{marketing,customer,restaurant-owner,manager,waiter,cashier,kitchen,platform-owner}/
├── docs/
├── .github/workflows/
├── .env.example
└── package.json
```

Roles and modules share secure backend rules, not independent databases or duplicated business logic. Dedicated page routes in each surface; role scopes apply to each API endpoint. If the existing app already combines several roles/surfaces, maintain its route and file structure.
