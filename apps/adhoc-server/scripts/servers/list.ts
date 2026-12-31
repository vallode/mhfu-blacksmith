/**
 * The machines the ad hoc server runs on, and what each is set to. What's the same on all of them is
 * in deploy/ (deploy/files.txt) and SHARED below; a server here says only what's its own.
 *
 * This repository is public: settings that are secret are only named here. They live on the machines,
 * and `servers set <NAME>` changes them.
 */

export interface ServerEntry {
  /** What the command calls it, and its name under adhoc.vallode.com. */
  name: string;
  /** Its environment on GitHub, which deploy.yml's list of servers names too. */
  environment: string;
  host: string;
  /** The machine's /etc/ssh/ssh_host_ed25519_key.pub, which setup.sh prints. */
  hostKey: string;
  settings: Record<string, string>;
  secrets: string[];
}

/** Settings every server has, with the same value. */
export const SHARED: { settings: Record<string, string>; secrets: string[] } = {
  settings: {},
  secrets: ["PEER_SECRET", "TEAM_ACCOUNTS"],
};

/** Secrets a server does without; the others are to have the same. */
export const OPTIONAL = new Set(["TEAM_ACCOUNTS"]);

/** In the order they're changed: Singapore first, as for a release, and the home last. */
export const SERVERS: ServerEntry[] = [
  {
    name: "sg",
    environment: "adhoc-server-sg",
    host: "sg.adhoc.vallode.com",
    hostKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAMTAeUf20Lq4UQ5YdX6FeYl6ZhH2SwjtyNO4nTwjA8A",
    settings: { SERVER_ID: "1", PEERS: "0=eu.adhoc.vallode.com" },
    secrets: [],
  },
  {
    name: "us",
    environment: "adhoc-server-us",
    host: "us.adhoc.vallode.com",
    hostKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIN6DpTde5dJCGJtOlZgGZwz+D9JQ2+Z4MkfmcpapfIpY",
    settings: { SERVER_ID: "2", PEERS: "0=eu.adhoc.vallode.com,1=sg.adhoc.vallode.com" },
    secrets: [],
  },
  {
    // The home: linking, event quests, votes and the dashboard are here alone.
    name: "eu",
    environment: "adhoc-server",
    host: "eu.adhoc.vallode.com",
    hostKey: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJMZv3xcy9X1OBnT9+uZtTupF0butQsAHKZ1NIPevrWP",
    settings: { API_LOCAL: "1", EVENT_QUESTS_DIR: "/var/lib/adhoc-server/event-quests" },
    secrets: [
      "ACCESS_AUD",
      "ACCESS_TEAM",
      "ALERT_WEBHOOK",
      "BACKUP_URL",
      "DISCORD_APPLICATION_ID",
      "LINK_SECRET",
    ],
  },
];

export const settingsOf = (server: ServerEntry) => ({ ...SHARED.settings, ...server.settings });
export const secretsOf = (server: ServerEntry) => [...SHARED.secrets, ...server.secrets];
/** Its number among the linked servers. */
export const idOf = (server: ServerEntry) => Number(settingsOf(server).SERVER_ID ?? 0);
