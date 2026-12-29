# adapters-jwt

`jwtSignIn({ issuer, audience, keys })` is the `SignIn` port for a server whose callers sign in with an identity provider that issues JSON Web Tokens: Cognito, Auth0, Entra, Keycloak and most others. `keys` is the provider's JWKS address, or the keys themselves.

It passes `signInContract`. It uses [`jose`](https://github.com/panva/jose), which needs only web-standard APIs.
