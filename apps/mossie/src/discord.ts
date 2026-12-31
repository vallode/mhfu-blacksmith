/**
 * The parts of Discord's HTTP interactions API the bot uses. Discord POSTs
 * each interaction (a slash command, an autocomplete keystroke) to the
 * Worker and takes the reply as the response, so there is no gateway
 * connection to keep. https://discord.com/developers/docs/interactions/overview
 */

export const API = "https://discord.com/api/v10";

export const InteractionType = {
  Ping: 1,
  ApplicationCommand: 2,
  /** A press of a reply's button, or a pick from its menu. */
  MessageComponent: 3,
  Autocomplete: 4,
  ModalSubmit: 5,
} as const;

/** An application command's kind: a slash command or a message's right-click menu. */
export const CommandType = {
  ChatInput: 1,
  Message: 3,
} as const;

export const ResponseType = {
  Pong: 1,
  ChannelMessage: 4,
  DeferredChannelMessage: 5,
  /** Acknowledges a button press or menu pick, to edit its message later. */
  DeferredUpdateMessage: 6,
  /** Edits the message whose button was pressed. */
  UpdateMessage: 7,
  AutocompleteResult: 8,
  Modal: 9,
} as const;

export const ComponentType = {
  ActionRow: 1,
  Button: 2,
  StringSelect: 3,
  TextInput: 4,
  /** Text, in a message made of components (COMPONENTS_V2). */
  TextDisplay: 10,
  MediaGallery: 12,
  /** A box round other components, with a coloured edge. */
  Container: 17,
  /** A modal's labelled wrapper for one input or menu. */
  Label: 18,
} as const;

export const TextInputStyle = {
  Short: 1,
  Paragraph: 2,
} as const;

export const ButtonStyle = {
  Primary: 1,
  Secondary: 2,
  /** Opens `url`; no interaction. */
  Link: 5,
} as const;

export const OptionType = {
  String: 3,
  /** Its value is the user's ID. */
  User: 6,
} as const;

/** Only the asker sees the message. */
export const EPHEMERAL = 1 << 6;

/**
 * The message is all components, laid out in order, with no content or embeds. A
 * message can be edited into one of these, but not back.
 */
export const COMPONENTS_V2 = 1 << 15;

export interface CommandOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  focused?: boolean;
  /** A subcommand's own options. */
  options?: CommandOption[];
}

export interface ModalSubmitField {
  type?: number;
  custom_id: string;
  value?: string;
  /** A menu's picks. */
  values?: string[];
}

export interface ModalSubmitComponent {
  type: number;
  components?: ModalSubmitField[];
  /** A label's one field. */
  component?: ModalSubmitField;
}

export interface Interaction {
  id: string;
  application_id: string;
  type: number;
  token: string;
  data?: {
    /** A command's name; a button press has none. */
    name?: string;
    options?: CommandOption[];
    /** CommandType: a message command names its target message. */
    type?: number;
    target_id?: string;
    resolved?: { messages?: Record<string, DiscordMessage> };
    /** A button press or menu pick: the component's custom_id, and the menu's picks. */
    custom_id?: string;
    component_type?: number;
    values?: string[];
    /** A modal submission: action rows of text inputs, or labels holding one input or menu. */
    components?: ModalSubmitComponent[];
  };
  guild_id?: string;
  channel_id?: string;
  /** The channel it was sent in, in part: its type, and a thread's parent. */
  channel?: { id: string; type: number; parent_id?: string | null };
  /** A button press: the message the button is on. */
  message?: DiscordMessage;
  /** In a server: who it is, and the IDs of their roles there. */
  member?: {
    user: DiscordUser;
    roles?: string[];
    nick?: string | null;
    /** Their permissions in the channel, a decimal bit set. */
    permissions?: string;
  };
  /** In a DM. */
  user?: DiscordUser;
}

export interface DiscordUser {
  id: string;
  username: string;
  /** The name they show, if they set one. */
  global_name?: string | null;
  bot?: boolean;
}

export interface DiscordMessage {
  id: string;
  channel_id?: string;
  content?: string;
  author?: DiscordUser;
  embeds?: Embed[];
  /** A forwarded message's copy of what it forwards. */
  message_snapshots?: { message: { content?: string; embeds?: Embed[] } }[];
  components?: ActionRow[];
  /** Who ran the command the message answers, or pressed the button that sent it. */
  interaction_metadata?: { user: DiscordUser };
}

export interface Embed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  /** The small line above the title, with an icon. */
  author?: { name: string; icon_url?: string };
  /** A small image at the embed's top right. */
  thumbnail?: { url: string };
  /** A large image under the fields. */
  image?: { url: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string };
}

export interface Button {
  type: typeof ComponentType.Button;
  style: number;
  label: string;
  custom_id?: string;
  url?: string;
  disabled?: boolean;
}

export interface StringSelect {
  type: typeof ComponentType.StringSelect;
  custom_id: string;
  options: { label: string; value: string; default?: boolean }[];
  placeholder?: string;
}

export interface TextInput {
  type: typeof ComponentType.TextInput;
  custom_id: string;
  style: number;
  label: string;
  min_length?: number;
  max_length?: number;
  required?: boolean;
  value?: string;
  placeholder?: string;
}

export interface ActionRow {
  type: typeof ComponentType.ActionRow;
  components: (Button | StringSelect | TextInput)[];
}

export interface TextDisplay {
  type: typeof ComponentType.TextDisplay;
  content: string;
}

export interface MediaGallery {
  type: typeof ComponentType.MediaGallery;
  items: { media: { url: string }; description?: string }[];
}

export interface Container {
  type: typeof ComponentType.Container;
  accent_color?: number;
  components: (TextDisplay | MediaGallery | ActionRow)[];
}

/** A message made of components: `flags` has COMPONENTS_V2. */
export interface ComponentMessage {
  flags: number;
  components: (TextDisplay | MediaGallery | Container | ActionRow)[];
}

/** A label wrapping a menu in a modal. */
export interface ModalLabel {
  type: typeof ComponentType.Label;
  label: string;
  component: StringSelect & { required?: boolean };
}

export interface ModalData {
  custom_id: string;
  title: string;
  components: (ActionRow | ModalLabel)[];
}

export interface MessageData {
  content?: string;
  embeds?: Embed[];
  /** Rows of buttons (up to five a row) or one menu a row. */
  components?: ActionRow[];
  flags?: number;
  allowed_mentions?: { parse: string[]; users?: string[] };
}

export type InteractionResponse =
  | { type: typeof ResponseType.Pong }
  | { type: typeof ResponseType.ChannelMessage; data: MessageData }
  | { type: typeof ResponseType.DeferredChannelMessage; data?: { flags?: number } }
  | { type: typeof ResponseType.DeferredUpdateMessage }
  | { type: typeof ResponseType.UpdateMessage; data: MessageData }
  | {
      type: typeof ResponseType.AutocompleteResult;
      data: { choices: { name: string; value: string }[] };
    }
  | { type: typeof ResponseType.Modal; data: ModalData };

/** Discord's limits on what a reply holds. */
export const LIMITS = {
  choices: 25,
  choiceName: 100,
  embedDescription: 4096,
  fieldValue: 1024,
  fields: 25,
  embeds: 10,
  /** Every title, description, field and footer of an embed together. */
  embedTotal: 6000,
  buttonLabel: 80,
  customId: 100,
} as const;

/** `s` cut to `max` characters, with an ellipsis if it was longer. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  // Not half a surrogate pair: an emoji at the cut goes whole.
  return `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

/**
 * Someone else's words as inline code, cut to \`max\` characters: Discord
 * shows them as typed, with no links, mentions or formatting.
 */
export function verbatim(s: string, max: number): string {
  return `\`${clip(s.replace(/`/g, "'").replace(/\s+/g, " "), max)}\``;
}

/** The value of a command's option by name. */
export function optionValue(interaction: Interaction, name: string): string | undefined {
  const v = interaction.data?.options?.find((o) => o.name === name)?.value;
  return v === undefined ? undefined : String(v);
}

/** The option being typed in an autocomplete interaction. */
export function focusedOption(interaction: Interaction): CommandOption | undefined {
  return interaction.data?.options?.find((o) => o.focused);
}

function modalField(interaction: Interaction, customId: string): ModalSubmitField | undefined {
  for (const row of interaction.data?.components ?? []) {
    const fields = row.component ? [row.component] : (row.components ?? []);
    const field = fields.find((c) => c.custom_id === customId);
    if (field !== undefined) return field;
  }
  return undefined;
}

/** The value of a modal's text input by custom_id. */
export function modalValue(interaction: Interaction, customId: string): string | undefined {
  return modalField(interaction, customId)?.value;
}

/** The first pick of a modal's menu by custom_id. */
export function modalChoice(interaction: Interaction, customId: string): string | undefined {
  return modalField(interaction, customId)?.values?.[0];
}

/** Whether the member has any of `bits` (or Administrator) in the channel. */
export function hasPermission(interaction: Interaction, ...bits: bigint[]): boolean {
  const given = interaction.member?.permissions;
  if (!given || !/^\d+$/.test(given)) return false;
  const p = BigInt(given);
  return [1n << 3n, ...bits].some((bit) => (p & bit) !== 0n);
}

export function userOf(interaction: Interaction): DiscordUser | undefined {
  return interaction.member?.user ?? interaction.user;
}

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error("not hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Whether a request is really from Discord: its Ed25519 signature, over the
 * timestamp header and the raw body, checks against the application's
 * public key (the Developer Portal's General Information page). Discord
 * sends test requests with bad signatures when the endpoint is set, and
 * stops sending to one that accepts them.
 */
export async function verifySignature(
  publicKeyHex: string,
  signatureHex: string | null,
  timestamp: string | null,
  body: string,
): Promise<boolean> {
  if (!signatureHex || !timestamp) return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexBytes(publicKeyHex),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      hexBytes(signatureHex),
      new TextEncoder().encode(timestamp + body),
    );
  } catch {
    return false;
  }
}

/**
 * Replaces the deferred reply's "thinking…" message with the real one, which
 * mentions no one.
 */
export async function editOriginal(
  interaction: Pick<Interaction, "application_id" | "token">,
  message: MessageData | ComponentMessage,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const res = await fetcher(
    `${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...message, allowed_mentions: { parse: [] } }),
    },
  );
  if (!res.ok) throw new Error(`Discord answered ${res.status} to the follow-up`);
}
