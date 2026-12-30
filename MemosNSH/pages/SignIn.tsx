// The first screen: connect to a Memos server (password, access token, or a provider the server offers), or keep
// memos on this device.

import { createMotion, Image, safeArea, Scroll, signal, Text, View } from "nsh";
// The app's icon at the size this page draws it (64 points, 3x): the store's 1024-pixel one is 790 KB.
import appIcon from "../assets/icon-sign-in.png";
import { normalizeServer } from "../api/client";
import { ApiError } from "../api/types";
import { describe } from "../store/memos";
import { signIn, useOnDevice } from "../store/session";
import { clearSsoFailure, lookUp, serverInfo, ssoFailure, ssoWorking, startSso } from "../store/sso";
import { Arrive, Banner, Button, duration, Field, glideNextLayout, haptics, type InputRef, liquidGlass, pointer, Segmented, Separator } from "../ui";

type Method = "password" | "token";

export function SignIn() {
  const method = signal<Method>("password");
  const server = signal("");
  const username = signal("");
  const password = signal("");
  const token = signal("");
  const tried = signal(false);
  const working = signal(false);
  const failure = signal<string | null>(null);
  let usernameField: InputRef | undefined;
  let passwordField: InputRef | undefined;
  let tokenField: InputRef | undefined;
  let serverField: InputRef | undefined;

  // What the server at the typed address said, while the address still names it.
  const info = () => {
    const found = serverInfo();
    return found && found.server === normalizeServer(server()) ? found : null;
  };
  const providers = () => info()?.providers ?? [];
  // Until the server answers, assume it takes a password, as most do.
  const allowsPassword = () => info()?.allowsPassword ?? true;
  const askingPassword = () => method() === "password" && allowsPassword();
  // Look the server up as the user moves on, so the form shows its ways in before they get there.
  const lookUpServer = () => {
    void lookUp(server()).then((found) => {
      if (found) glideNextLayout();
    });
  };

  const serverError = () => (tried() && !server().trim() ? "Enter the server’s address, like memos.example.com." : null);
  const usernameError = () => (tried() && askingPassword() && !username().trim() ? "Enter your username." : null);
  const passwordError = () => (tried() && askingPassword() && !password() ? "Enter your password." : null);
  const tokenError = () => (tried() && method() === "token" && !token().trim() ? "Paste an access token from Settings → My Account." : null);

  const submit = async () => {
    // Return pressed again while signing in.
    if (working()) return;
    tried.set(true);
    failure.set(null);
    clearSsoFailure();
    // The first field to fix takes the focus.
    const invalid = serverError() ? serverField : usernameError() ? usernameField : passwordError() ? passwordField : tokenError() ? tokenField : undefined;
    if (serverError() || usernameError() || passwordError() || tokenError()) {
      haptics.notify("error");
      return invalid?.focus();
    }
    working.set(true);
    try {
      // One press looks the server up and signs in, unless it turns out to want something other than a password.
      const found = method() === "password" ? await lookUp(server()) : null;
      if (found && !found.allowsPassword) {
        glideNextLayout();
        return;
      }
      await signIn(
        server(),
        method() === "password" ? { username: username().trim(), password: password() } : { token: token() },
      );
      haptics.notify("success");
    } catch (error) {
      haptics.notify("error");
      failure.set(error instanceof ApiError ? error.message : describe(error));
    } finally {
      working.set(false);
    }
  };

  const enter = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [16, 0] }, duration: duration.slow, easing: "easeOut" } });

  return (
    <View class="flex-1 bg-background">
    {/* The window's top strip drags it, as a title bar does (the window has no visible one). */}
    <If when={pointer}>
      <View desktop={{ windowDrag: true }} class="absolute top-0 right-0 left-0 z-10 h-13" />
    </If>
    <Scroll
      class="flex-1 bg-background pb-[env(keyboard-inset-height)]"
      contentClass="grow items-center justify-center px-6 py-10"
      contentStyle={{ paddingTop: safeArea().top + 40, paddingBottom: safeArea().bottom + 40 }}
      keyboardShouldPersistTaps="handled"
    >
      <View
        desktop={{ windowDrag: true }}
        class={`w-full ${pointer ? "max-w-96 gap-5 rounded-(--radius-card) border border-card-border bg-card p-7 shadow-md shadow-shadow/60" : "max-w-96 gap-6"}`}
        style={[{ borderCurve: "continuous" }, enter.style]}
      >
        <View class="items-center gap-3">
          <Image src={appIcon} accessibilityElementsHidden style={{ borderCurve: "continuous" }} class="size-16 rounded-(--radius-card)" />
          <View class="items-center gap-1">
            <Text role="header" class="font-serif text-3xl font-semibold text-foreground">Memos</Text>
            <Text class="text-center text-sm text-muted-foreground">Sign in to your Memos server.</Text>
          </View>
        </View>

        <Segmented
          label="Sign in with"
          value={method()}
          onChange={(value) => {
            // The form below grows or shrinks by a field: it glides there instead of snapping.
            glideNextLayout();
            method.set(value);
            failure.set(null);
            clearSsoFailure();
          }}
          options={[
            { value: "password", label: "Password" },
            { value: "token", label: "Access token" },
          ]}
        />

        <View class="gap-4">
          <Field
            label="Server"
            autoFocus={pointer}
            value={server()}
            onChange={server.set}
            error={serverError()}
            placeholder="memos.example.com"
            keyboardType="url"
            autoComplete="url"
            autoCapitalize="none"
            returnKeyType="next"
            ref={(input) => (serverField = input)}
            onBlur={lookUpServer}
            onSubmit={() => {
              lookUpServer();
              (method() === "password" ? usernameField : tokenField)?.focus();
            }}
            testID="server"
          />
          <If
            when={method() === "password"}
            else={
              <Field
                label="Access token"
                value={token()}
                onChange={token.set}
                error={tokenError()}
                help="Create one in Memos under Settings → My Account."
                masked
                autoCapitalize="none"
                returnKeyType="go"
                ref={(input) => (tokenField = input)}
                onSubmit={() => void submit()}
                testID="token"
              />
            }
          >
            <If
              when={allowsPassword()}
              else={
                <Arrive>
                  <Text class="text-sm text-muted-foreground" testID="passwords-off">
                    {providers().length === 0
                      ? "This server has passwords turned off, and its sign-in providers answer only its own web page. Use an access token."
                      : providers().length === 1
                        ? `This server has passwords turned off. Continue with ${providers()[0].title}, or use an access token.`
                        : "This server has passwords turned off. Continue with a provider below, or use an access token."}
                  </Text>
                </Arrive>
              }
            >
            <Field
              label="Username"
              value={username()}
              onChange={username.set}
              error={usernameError()}
              autoComplete="username"
              autoCapitalize="none"
              returnKeyType="next"
              ref={(input) => (usernameField = input)}
              onSubmit={() => passwordField?.focus()}
              testID="username"
            />
            <Field
              label="Password"
              value={password()}
              onChange={password.set}
              error={passwordError()}
              masked
              autoComplete="current-password"
              returnKeyType="go"
              ref={(input) => (passwordField = input)}
              onSubmit={() => void submit()}
              testID="password"
            />
            </If>
          </If>
        </View>

        <If when={failure() ?? ssoFailure()}>
          <Banner title="Couldn’t sign in" description={failure() ?? ssoFailure() ?? undefined} />
        </If>

        <If when={method() === "token" || allowsPassword()}>
          <Button
            label={working() ? "Signing in…" : "Sign in"}
            variant={!pointer && liquidGlass ? "glassProminent" : "primary"}
            size="md"
            loading={working()}
            disabled={ssoWorking() !== null}
            onPress={() => void submit()}
            testID="sign-in"
          />
        </If>

        <If when={info()?.providersWebOnly && allowsPassword()}>
          <Text class="text-xs text-muted-foreground" testID="providers-web-only">
            This server’s sign-in providers answer only its own web page. Here, sign in with a password or an access token.
          </Text>
        </If>

        <View class="flex-row items-center gap-3">
          <Separator class="flex-1 self-center" />
          <Text class="text-xs text-faint">or</Text>
          <Separator class="flex-1 self-center" />
        </View>

        {/* Only where the server offers them, so most people never see an empty promise. */}
        <If when={providers().length > 0}>
          <Arrive class="gap-2">
            <Each of={providers()} key={(provider) => provider.name}>
              {(provider) => (
                <Button
                  label={ssoWorking() === provider().name ? "Signing in…" : `Continue with ${provider().title}`}
                  variant={!pointer && liquidGlass ? "glass" : "secondary"}
                  size="md"
                  icon="key-round"
                  loading={ssoWorking() === provider().name}
                  disabled={working() || (ssoWorking() !== null && ssoWorking() !== provider().name)}
                  onPress={() => {
                    failure.set(null);
                    void startSso(provider());
                  }}
                  testID={`sso-${provider().name}`}
                />
              )}
            </Each>
          </Arrive>
        </If>

        <View class="gap-1.5">
          <Button label="Use on this device" variant={!pointer && liquidGlass ? "glass" : "secondary"} size="md" icon={pointer ? "monitor" : "smartphone"} onPress={() => void useOnDevice()} testID="on-device" />
          <Text class="text-center text-xs text-muted-foreground">Memos stay on this device and never upload.</Text>
        </View>
      </View>
    </Scroll>
    </View>
  );
}
