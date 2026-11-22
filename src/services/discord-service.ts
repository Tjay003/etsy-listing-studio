export interface DiscordConfig {
  inviteUrl: string | null;
  guildId: string | null;
  webhookConfigured: boolean;
}

export type DiscordAnnouncementResult =
  | { sent: false; reason: "webhook_not_configured" }
  | { sent: boolean; status: number };

export function getDiscordConfig(): DiscordConfig {
  return {
    inviteUrl: process.env.DISCORD_INVITE_URL?.trim() || null,
    guildId: process.env.DISCORD_GUILD_ID?.trim() || null,
    webhookConfigured: Boolean(
      process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL?.trim(),
    ),
  };
}

export async function postDiscordAnnouncement(params: {
  title: string;
  message: string;
  url?: string;
}): Promise<DiscordAnnouncementResult> {
  const webhookUrl = process.env.DISCORD_ANNOUNCEMENT_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    return { sent: false, reason: "webhook_not_configured" };
  }

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      embeds: [
        {
          title: params.title,
          description: params.message,
          url: params.url,
        },
      ],
    }),
  });

  return { sent: res.ok, status: res.status };
}
