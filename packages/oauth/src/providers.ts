export interface OAuthProviderConfig {
  id: string;
  name: string;
  mode: "pkce" | "device" | "token" | "custom";
  authorizeUrl: string;
  tokenUrl: string;
  deviceCodeUrl: string;
  clientId: string;
  scopes: string;
}

export const OAUTH_PROVIDERS: OAuthProviderConfig[] = [
  { id: 'agy', name: 'agy', mode: 'pkce', authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', deviceCodeUrl: '', clientId: '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com', scopes: '' },
  { id: 'amazon-q', name: 'amazon-q', mode: 'device', authorizeUrl: '', tokenUrl: 'https://oidc.us-east-1.amazonaws.com/token', deviceCodeUrl: 'https://oidc.us-east-1.amazonaws.com/device_authorization', clientId: '', scopes: '' },
  { id: 'antigravity', name: 'antigravity', mode: 'pkce', authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', deviceCodeUrl: '', clientId: '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com', scopes: '' },
  { id: 'claude', name: 'claude', mode: 'pkce', authorizeUrl: 'https://claude.ai/oauth/authorize', tokenUrl: 'https://api.anthropic.com/v1/oauth/token', deviceCodeUrl: '', clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e', scopes: '' },
  { id: 'cline', name: 'cline', mode: 'custom', authorizeUrl: 'https://api.cline.bot/api/v1/auth/authorize', tokenUrl: 'https://api.cline.bot/api/v1/auth/token', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'clinepass', name: 'clinepass', mode: 'custom', authorizeUrl: 'https://api.cline.bot/api/v1/auth/authorize', tokenUrl: 'https://api.cline.bot/api/v1/auth/token', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'codebuddy-cn', name: 'codebuddy-cn', mode: 'device', authorizeUrl: '', tokenUrl: 'https://copilot.tencent.com/v2/plugin/auth/token', deviceCodeUrl: 'https://copilot.tencent.com/v2/plugin/auth/state', clientId: '', scopes: '' },
  { id: 'codebuddy-intl', name: 'codebuddy-intl', mode: 'device', authorizeUrl: '', tokenUrl: 'https://www.codebuddy.ai/v2/plugin/auth/token', deviceCodeUrl: 'https://www.codebuddy.ai/v2/plugin/auth/state', clientId: '', scopes: '' },
  { id: 'codex', name: 'codex', mode: 'pkce', authorizeUrl: 'https://auth.openai.com/oauth/authorize', tokenUrl: 'https://auth.openai.com/oauth/token', deviceCodeUrl: '', clientId: 'app_EMoamEEZ73f0CkXaXp7hrann', scopes: '' },
  { id: 'copilot-m365-web', name: 'copilot-m365-web', mode: 'pkce', authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', deviceCodeUrl: '', clientId: 'c0ab8ce9-e9a0-42e7-b064-33d422df41f1', scopes: '' },
  { id: 'cursor', name: 'cursor', mode: 'custom', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'devin-cli', name: 'devin-cli', mode: 'custom', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'devin-desktop', name: 'devin-desktop', mode: 'pkce', authorizeUrl: 'https://app.devin.ai/auth/cli/continue', tokenUrl: 'https://api.devin.ai/auth/cli/token', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'freebuff', name: 'freebuff', mode: 'device', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: 'https://freebuff.com/api/auth/cli/code', clientId: '', scopes: '' },
  { id: 'ghe-copilot', name: 'ghe-copilot', mode: 'device', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: 'Iv1.b507a08c87ecfe98', scopes: '' },
  { id: 'github', name: 'github', mode: 'device', authorizeUrl: '', tokenUrl: 'https://github.com/login/oauth/access_token', deviceCodeUrl: 'https://github.com/login/device/code', clientId: 'Iv1.b507a08c87ecfe98', scopes: '' },
  { id: 'gitlab-duo', name: 'gitlab-duo', mode: 'pkce', authorizeUrl: 'https://gitlab.com/oauth/authorize', tokenUrl: 'https://gitlab.com/oauth/token', deviceCodeUrl: '', clientId: '', scopes: 'ai_features read_user' },
  { id: 'google-ai-ultra-hermes', name: 'google-ai-ultra-hermes', mode: 'pkce', authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', deviceCodeUrl: '', clientId: '362107531596-6im69aj88ts1deig50d8gqr3b5k3664j.apps.googleusercontent.com', scopes: '' },
  { id: 'grok-cli', name: 'grok-cli', mode: 'device', authorizeUrl: 'https://auth.x.ai/oauth2/authorize', tokenUrl: 'https://auth.x.ai/oauth2/token', deviceCodeUrl: '', clientId: 'b1a00492-073a-47ea-816f-4c329264a828', scopes: '' },
  { id: 'inf-code', name: 'inf-code', mode: 'custom', authorizeUrl: 'https://infcode.example/infcode/login', tokenUrl: 'https://infcode.example/acode/v1/login_by_authcode', deviceCodeUrl: '', clientId: 'infcode', scopes: '' },
  { id: 'kilocode', name: 'kilocode', mode: 'device', authorizeUrl: '', tokenUrl: 'https://api.kilo.ai/api/device-auth/codes', deviceCodeUrl: 'https://api.kilo.ai/api/device-auth/codes', clientId: '', scopes: '' },
  { id: 'kimi-coding', name: 'kimi-coding', mode: 'device', authorizeUrl: '', tokenUrl: 'https://auth.kimi.com/api/oauth/token', deviceCodeUrl: 'https://auth.kimi.com/api/oauth/device_authorization', clientId: '17e5f671-d194-4dfb-9706-5516cb48c098', scopes: '' },
  { id: 'kiro', name: 'kiro', mode: 'device', authorizeUrl: '', tokenUrl: 'https://oidc.us-east-1.amazonaws.com/token', deviceCodeUrl: 'https://oidc.us-east-1.amazonaws.com/device_authorization', clientId: '', scopes: '' },
  { id: 'megabrain', name: 'megabrain', mode: 'device', authorizeUrl: '', tokenUrl: 'https://api.kilo.ai/api/device-auth/codes', deviceCodeUrl: 'https://api.kilo.ai/api/device-auth/codes', clientId: '', scopes: '' },
  { id: 'minimax-code', name: 'minimax-code', mode: 'device', authorizeUrl: '', tokenUrl: 'https://account.minimax.io/oauth2/token', deviceCodeUrl: 'https://account.minimax.io/oauth2/device/code', clientId: 'mcode-public', scopes: 'agent.default' },
  { id: 'mistral-vibe', name: 'mistral-vibe', mode: 'device', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: 'https://console.mistral.ai/api/vibe/sign-in', clientId: '', scopes: '' },
  { id: 'muse-code', name: 'muse-code', mode: 'device', authorizeUrl: '', tokenUrl: 'https://auth.meta.com/oidc/device/token/', deviceCodeUrl: 'https://auth.meta.com/oidc/device/authorization/', clientId: '1031625952748946', scopes: '' },
  { id: 'openference', name: 'openference', mode: 'pkce', authorizeUrl: 'https://openference.com/app/oauth/authorize', tokenUrl: 'https://openference.com/oauth/token', deviceCodeUrl: '', clientId: 'omniroute', scopes: '' },
  { id: 'qoder', name: 'qoder', mode: 'custom', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'qwenwork', name: 'qwenwork', mode: 'device', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: 'https://gateway.qwenwork.cn', clientId: 'e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb', scopes: '' },
  { id: 'qwenwork-enterprise', name: 'qwenwork-enterprise', mode: 'device', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: 'https://gateway.qwenwork.cn', clientId: 'e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb', scopes: '' },
  { id: 'renderhour', name: 'renderhour', mode: 'pkce', authorizeUrl: 'https://renderhour.com/oauth/authorize', tokenUrl: 'https://renderhour.com/api/oauth/token', deviceCodeUrl: '', clientId: 'rhc_omniroute', scopes: '' },
  { id: 'trae', name: 'trae', mode: 'custom', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: 'en1oxy7wnw8j9n', scopes: '' },
  { id: 'workbuddy', name: 'workbuddy', mode: 'device', authorizeUrl: '', tokenUrl: 'https://www.workbuddy.ai/v2/plugin/auth/token', deviceCodeUrl: 'https://www.workbuddy.ai/v2/plugin/auth/state', clientId: '', scopes: '' },
  { id: 'xai-oauth', name: 'xai-oauth', mode: 'pkce', authorizeUrl: 'https://auth.x.ai/oauth2/authorize', tokenUrl: 'https://auth.x.ai/oauth2/token', deviceCodeUrl: '', clientId: 'b1a00492-073a-47ea-816f-4c329264a828', scopes: '' },
  { id: 'zed', name: 'zed', mode: 'custom', authorizeUrl: '', tokenUrl: '', deviceCodeUrl: '', clientId: '', scopes: '' },
  { id: 'zed-hosted', name: 'zed-hosted', mode: 'custom', authorizeUrl: 'https://zed.dev/native_app_signin', tokenUrl: '', deviceCodeUrl: '', clientId: '', scopes: '' },
];