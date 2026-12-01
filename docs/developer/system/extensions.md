# Client Extensions

The web client uses npm packages for parts of its behaviour, and some of
these packages are maintained outside this repository. This page lists
them, describes how the Building Models page is wired into the client,
and summarises the modular architecture proposed for domain-specific
pages.

## Packages Used by the Client

| Package                                  | Source                                                         | Role in the client                                                                                                                                                    |
| :--------------------------------------- | :------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@into-cps-association/dt-automation`    | `lib/dt-automation/` in this repository                        | Data, state and GitLab operations for creating, managing and executing DTs. The client takes it from npm (`^0.2.0` in `client/package.json`).                         |
| `@into-cps-association/bim-kit`          | [ifc-utils](https://github.com/INTO-CPS-Association/ifc-utils) | IFC to glTF conversion in the browser, the binding manifest and the viewer of the [Building Models](../../user/website/bim.md) page. The client pins version `0.1.1`. |
| `@into-cps-association/dtaas-extensions` | `client/dtaas-extensions/` in this repository                  | The contract between the client and its domain extensions. The client links the local package (`link:./dtaas-extensions`).                                            |

The [client page](../codebase/client.md) describes the classes of
`dt-automation`, and [Publish Packages](../codebase/publish-packages.md)
describes how it is released.

## The Building Models Page

The domain logic of the Building Models page lives in `bim-kit`. The
client holds three wiring files in `client/src/route/bim/`:

- `Bim.tsx` places the page in the DTaaS layout and hands the viewer the
  library URL of the signed-in user.
- `library.ts` names the folder that holds the models, `common/models`.
- `persistGeometry.ts` writes a model converted in the browser back to
  the library, so that each model is converted once.

A change to how a model is drawn reaches DTaaS as a new version of
`bim-kit`. The page is still wired into the client by hand, in the route
table (`src/routes.tsx`), the menu (`src/page/MenuItems.tsx`), the icon
registry (`src/components/appIcons.tsx`) and `package.json`. A page for
another domain would have to edit the same files.

## The Extension Contract

`client/dtaas-extensions/` holds `@into-cps-association/dtaas-extensions`, the contract
between the client and its domain extensions: the `DtaasExtension` type, the
`HostServices` types, the schema of `visualisation.json`, the validation helpers
and a test harness with `fakeHostServices`, `fakeSignals` and
`checkConformance`, so an extension is tested without a running installation.
Its README describes the package and `yarn test:dtaas-extensions` runs its tests.

An extension declares the contract revision it was built against (`sdk: 1`),
which is separate from the npm version of the package, and a host refuses an
extension built for another revision. An extension may also declare the versions
of the API it works with as a semver range (`apiRange`, such as `^1.1`). A host
refuses an extension whose range does not include the API version the host
implements (`SDK_VERSION`).

## The Extension Host

`client/src/extension/` is the host side of the contract. It reads the
extensions compiled into a build from `client/src/extensions.ts`, an empty list
today, and decides which of them run. An extension is left out, with the reason
in the browser console, when it is malformed, when its `apiRange` does not
include the host's API version, when its id is taken, when
`REACT_APP_EXTENSIONS_DISABLED` in `env.js` lists it, when its
`REACT_APP_EXT_<ID>_*` keys do not satisfy its configuration schema or when it
requires a service that no enabled extension provides.

The host mounts every contribution point of the contract: pages under `/<id>`,
menu items after the core ones, tabs on the Digital Twins page, Library previews
at `/library/preview?file=<path>` and a Redux slice at `state.ext.<id>`. It
calls `setup` of each extension once and gives each one the SDK's
`HostServices`: the signed-in user, the library, the workspace files, GitLab,
the snackbar, the page shell, settings, a logger, its configuration and the
services of other extensions that it names in `requires`. The GitLab credentials
stay in the client core. An extension does not import client internals or the
code of another extension. Until the common visualisation core joins the client,
the `signals` service delivers nothing and reports every connection as down.

## Proposed Modular Architecture

The rest of the modular architecture described here is a proposal.

The contract itself is the `client/dtaas-extensions/` package described above. The
[dtaas-extensions](https://github.com/INTO-CPS-Association/dtaas-extensions)
repository holds the proposal it came from. In the proposal:

- A domain extension is an npm package. It declares what it contributes,
  such as pages, navigation entries, digital twin tabs, asset previews,
  anchor kinds, converters, encoding presets and substrates, as one
  `DtaasExtension` object.
- The host passes platform services to each extension through a `HostServices`
  object: authentication, the library, the workspace contents API, GitLab, live
  signals, the visualisation service, user interface helpers, logging, settings
  and configuration. An extension does not import client internals.
- The client lists the extensions compiled into a build in one file,
  `src/extensions.ts`. A deployment can disable a compiled-in extension
  in `env.js` with `REACT_APP_EXTENSIONS_DISABLED`.
- A common visualisation core, `dtaas-visualisation`, holds the parts
  that do not depend on the domain: live data transport, the temporal
  store, anchor resolution, encoding rules and the standard substrates.
- `bim-kit` is moved onto the contract, and the wiring files in
  `client/src/route/bim/` move into it.

The `examples/bim` folder of the dtaas-extensions repository ports `bim-kit`
0.1.1 onto the contract as a private package.

The figure shows the direction of this architecture. Domain-specific
extensions add pages to the web interface, and the common services are
grouped into a generic set and a set for each domain, such as IFC for
construction and buildings. Of the two extensions drawn, the Buildings
page exists in the client today, as a hand-wired route.

![Multi-domain digital twins](multi-domain.png#only-light)
![Multi-domain digital twins](multi-domain-dark.png#only-dark)

The dtaas-extensions repository documents the proposal in detail:

- [Modular architecture proposal](https://github.com/INTO-CPS-Association/dtaas-extensions/blob/main/docs/dtaas-client-modular-architecture.md)
- [Writing an extension](https://github.com/INTO-CPS-Association/dtaas-extensions/blob/main/docs/extension-authoring.md)
- [Integrating the package into a host](https://github.com/INTO-CPS-Association/dtaas-extensions/blob/main/docs/host-integration.md)
- [The `visualisation.json` schema](https://github.com/INTO-CPS-Association/dtaas-extensions/blob/main/docs/visualisation-schema.md)
- [The bim-kit port](https://github.com/INTO-CPS-Association/dtaas-extensions/blob/main/examples/bim/README.md)
