const en = {
  recordedLiveBadge: "LIVESTREAM",
  channelLiveFeed: "Livestreams",
  channelLiveFeedHint: "Hidden livestreams can still be found on the channel's own page.",
  channelLiveFeedHidden: "Hide from feed and Live",
  channelLiveChecks: "Check for livestreams",
  channelLiveChecksHint: "Asks the channel every few minutes whether it is live, so a stream shows the moment it starts. Off, its streams still arrive when they are announced and once they are recorded, with far fewer requests to YouTube.",
  channelLiveChecksOff: "Off",
  channelLiveChecksOn: "Every few minutes",
};

type LiveStreamMessages = typeof en;

const de: LiveStreamMessages = {
  recordedLiveBadge: "LIVESTREAM",
  channelLiveFeed: "Livestreams",
  channelLiveFeedHint: "Ausgeblendete Livestreams bleiben auf der Kanalseite sichtbar.",
  channelLiveFeedHidden: "In Feed und Live ausblenden",
  channelLiveChecks: "Nach Livestreams suchen",
  channelLiveChecksHint: "Fragt den Kanal alle paar Minuten, ob er live ist, damit ein Stream sofort erscheint. Aus: Streams kommen weiterhin, sobald sie angekündigt und aufgezeichnet sind, mit weit weniger Anfragen an YouTube.",
  channelLiveChecksOff: "Aus",
  channelLiveChecksOn: "Alle paar Minuten",
};

export const liveStreamMessages = { en, de, pl: en, fr: en, es: en, "pt-BR": en, ru: en, ja: en, hu: en } as const;
