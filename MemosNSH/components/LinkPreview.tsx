// The open memo's link preview: its first web link, as the server reads the page, in a card that opens it.

import { effect, network, openUrl } from "nsh";
import { firstWebLink } from "../lib/markdown";
import { linkPreview, loadLinkPreview } from "../store/linkPreviews";
import { Arrive, LinkCard, toastError } from "../ui";

/** The host of `url`, without `www.` (`github.com`). */
export function hostOf(url: string): string {
  const host = /^https?:\/\/(?:[^@/?#]*@)?([^/?#]+)/i.exec(url)?.[1] ?? url;
  return host.replace(/^www\./i, "");
}

/** The preview of the first web link in `content`, once the server has read the page; nothing while it reads, or when
 * the page has no title. */
export function LinkPreview(props: { content: string }) {
  const url = () => firstWebLink(props.content);
  // Asked again when the device comes back online, and whenever an edit changes the link.
  effect(() => {
    const target = url();
    if (target && network().online) void loadLinkPreview(target);
  });
  const preview = () => {
    const target = url();
    return target ? linkPreview(target) : undefined;
  };
  return (
    <If when={preview()}>
      {(found) => (
        <Arrive>
          <LinkCard
            title={found().title!.trim()}
            host={hostOf(found().url)}
            image={found().image || undefined}
            onPress={() => {
              openUrl(found().url).catch(() => toastError("Couldn’t open the link."));
            }}
            testID="link-preview"
          />
        </Arrive>
      )}
    </If>
  );
}

