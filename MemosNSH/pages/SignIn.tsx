// The first screen: connect to a Memos server (password or access token), or keep memos on this device.

import { createMotion, type InputRef, Image, safeArea, Scroll, signal, Text, View } from "nsh";
import appIcon from "../assets/icon.png";
import { ApiError } from "../api/types";
import { describe } from "../store/memos";
import { signIn, useOnDevice } from "../store/session";
import { Banner, Button, duration, Field, glideNextLayout, haptics, pointer, Segmented, Separator } from "../ui";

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

  const serverError = () => (tried() && !server().trim() ? "Enter the server’s address, like memos.example.com." : null);
  const usernameError = () => (tried() && method() === "password" && !username().trim() ? "Enter your username." : null);
  const passwordError = () => (tried() && method() === "password" && !password() ? "Enter your password." : null);
  const tokenError = () => (tried() && method() === "token" && !token().trim() ? "Paste an access token from Settings → My Account." : null);

  const submit = async () => {
    // Return pressed again while signing in.
    if (working()) return;
    tried.set(true);
    failure.set(null);
    // The first field to fix takes the focus.
    const invalid = serverError() ? serverField : usernameError() ? usernameField : passwordError() ? passwordField : tokenError() ? tokenField : undefined;
    if (serverError() || usernameError() || passwordError() || tokenError()) {
      haptics.notify("error");
      return invalid?.focus();
    }
    working.set(true);
    try {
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
            onSubmit={() => (method() === "password" ? usernameField : tokenField)?.focus()}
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
        </View>

        <If when={failure()}>
          <Banner title="Couldn’t sign in" description={failure() ?? undefined} />
        </If>

        <Button
          label={working() ? "Signing in…" : "Sign in"}
          variant="primary"
          size="md"
          loading={working()}
          onPress={() => void submit()}
          testID="sign-in"
        />

        <View class="flex-row items-center gap-3">
          <Separator class="flex-1" />
          <Text class="text-xs text-faint">or</Text>
          <Separator class="flex-1" />
        </View>

        <View class="gap-1.5">
          <Button label="Use on this device" variant="secondary" size="md" icon={pointer ? "monitor" : "smartphone"} onPress={() => void useOnDevice()} testID="on-device" />
          <Text class="text-center text-xs text-muted-foreground">Memos stay on this device and never upload.</Text>
        </View>
      </View>
    </Scroll>
    </View>
  );
}
