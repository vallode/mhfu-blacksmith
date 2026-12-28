/*
 * Loaded into a PPSSPP by ports.ts: its connections to the two ports it has
 * built in for ad hoc servers go to those HUNT_PORTS names instead, so that
 * each hunt's games reach a server of their own.
 */
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>

static int ctl, relay;

/* Said in PPSSPP's log: psp.ts doesn't let a game run without it. */
__attribute__((constructor)) static void start(void) {
  const char *ports = getenv("HUNT_PORTS");
  if (ports && sscanf(ports, "%d,%d", &ctl, &relay) == 2)
    fprintf(stderr, "Ad hoc ports: %d,%d\n", ctl, relay);
}

static int to_ours(int s, const struct sockaddr *address, socklen_t size) {
  struct sockaddr_in to;
  if (address && address->sa_family == AF_INET && size >= sizeof to) {
    memcpy(&to, address, sizeof to);
    int port = ntohs(to.sin_port);
    if (port == 27312) to.sin_port = htons(ctl);
    if (port == 27313) to.sin_port = htons(relay);
    return connect(s, (struct sockaddr *)&to, sizeof to);
  }
  return connect(s, address, size);
}

__attribute__((used, section("__DATA,__interpose"))) static const struct {
  const void *ours, *theirs;
} swap[] = {{(const void *)to_ours, (const void *)connect}};
