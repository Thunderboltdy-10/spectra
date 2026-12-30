import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocket } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { placeMemberId, readPlaceTicket, signPlaceTicket } from "../shared/place-ticket.mjs";
import { installPlaceRooms, placeFrame } from "./place-rooms.mjs";

const key = "k".repeat(40);
const opened = [];

async function rooms(options = {}) {
  const http = createServer();
  const installed = installPlaceRooms(http, { key, answerMs: 60, ...options });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  opened.push(() => {
    installed.close();
    http.close();
  });
  return { url: `ws://127.0.0.1:${http.address().port}/_spectra/places`, installed };
}

const claims = (who, over = {}) => ({ room: "folder:f1", under: ["folder:f1", "folder:top"], sub: who, id: `${who}-tab`, name: `${who} name`, ...over });

function join(url, who, over = {}, at = Date.now(), signing = key) {
  const socket = new WebSocket(url, ["spectra-places", signPlaceTicket(claims(who, over), signing, at)]);
  const heard = [];
  const member = { socket, heard, closed: null, say: (message) => socket.send(JSON.stringify(message)), last: (t) => heard.filter((message) => message.t === t).at(-1) };
  socket.on("message", (data) => heard.push(JSON.parse(String(data))));
  socket.on("close", (code) => (member.closed = code));
  socket.on("error", () => (member.closed ??= "refused"));
  opened.push(() => socket.terminate());
  return member;
}
const until = async (check) => {
  for (let tries = 0; tries < 200 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(Boolean(check())).toBe(true);
};
const quiet = () => new Promise((resolve) => setTimeout(resolve, 40));

afterEach(() => {
  for (const close of opened.splice(0)) close();
});

describe("the ticket", () => {
  it("lasts a minute, and is only read as it was signed", () => {
    const ticket = signPlaceTicket(claims("ana"), key, 1_000);
    expect(readPlaceTicket(ticket, key, 2_000)).toMatchObject({ room: "folder:f1", sub: "ana" });
    expect(readPlaceTicket(ticket, key, 62_000)).toBeNull();
    expect(readPlaceTicket(ticket, "x".repeat(40), 2_000)).toBeNull();
    expect(readPlaceTicket(`${ticket}x`, key, 2_000)).toBeNull();
    expect(readPlaceTicket(signPlaceTicket(claims("ana", { room: "artifact:a" }), key), key)).toBeNull();
  });

  it("gives a tab its own id, never another account's", () => {
    expect(placeMemberId("ana", "t1")).toBe(placeMemberId("ana", "t1"));
    expect(placeMemberId("ana", "t1")).not.toBe(placeMemberId("ben", "t1"));
  });
});

describe("what a page may say", () => {
  it("is ids and a place on the thing, nothing else", () => {
    expect(placeFrame({ on: ["work:n1", "a1"], x: 0.51234, y: 9, n: 3, o: 2, d: "n2", name: "Secret plans" })).toEqual({ on: ["work:n1", "a1"], x: 0.512, y: 1, n: 3, o: 2, d: "n2" });
    expect(placeFrame({ on: ["Secret plans"], x: 0, y: 0 })).toBeNull();
    expect(placeFrame({ on: "work:n1" })).toBeNull();
    expect(placeFrame({ on: ["n1"], d: "<b>" })).toEqual({ on: ["n1"], x: 0.5, y: 0.5 });
  });
});

describe("a room", () => {
  it("shows people to each other by their ticket, and what each points at", async () => {
    const { url } = await rooms();
    const ana = join(url, "ana");
    await until(() => ana.last("here"));
    expect(ana.last("here").people).toEqual([]);
    ana.say({ color: "teal", f: { on: ["work:n1"], x: 0.2, y: 0.4 } });
    await quiet();
    const ben = join(url, "ben");
    await until(() => ben.last("here"));
    expect(ben.last("here").people).toEqual([{ id: "ana-tab", account: "ana", name: "ana name", color: "teal", f: { on: ["work:n1"], x: 0.2, y: 0.4 } }]);
    await until(() => ana.last("in"));
    expect(ana.last("in").person).toEqual({ id: "ben-tab", account: "ben", name: "ben name" });
    ben.say({ id: "ana-tab", name: "Ana", account: "ana", f: { on: ["work:n2"], x: 0, y: 0, name: "Private" } });
    await until(() => ana.last("is"));
    expect(ana.last("is")).toEqual({ t: "is", id: "ben-tab", f: { on: ["work:n2"], x: 0, y: 0 } });
    ben.say({ ai: "run1", f: { on: ["work:n2"], x: 1, y: 1 } });
    await until(() => ana.last("is").ai);
    expect(ana.last("is")).toEqual({ t: "is", id: "ben-tab", ai: "run1", f: { on: ["work:n2"], x: 1, y: 1 } });
    ben.socket.close();
    await until(() => ana.last("out"));
    expect(ana.last("out")).toEqual({ t: "out", id: "ben-tab" });
  });

  it("is only for its own place, and one person's tabs are not other people", async () => {
    const { url } = await rooms();
    const ana = join(url, "ana");
    const again = join(url, "ana", { id: "ana-two" });
    const else_ = join(url, "ben", { room: "folder:f2", under: ["folder:f2"] });
    await until(() => ana.last("here") && again.last("here") && else_.last("here"));
    again.say({ f: { on: ["work:n1"] } });
    else_.say({ f: { on: ["work:n1"] } });
    await quiet();
    expect(ana.heard.map((message) => message.t)).toEqual(["here"]);
    expect(else_.last("here").people).toEqual([]);
  });

  it("turns away a ticket that isn't Spectra's", async () => {
    const { url } = await rooms();
    const stranger = join(url, "eve", {}, Date.now(), "e".repeat(40));
    await until(() => stranger.closed);
    expect(stranger.heard).toEqual([]);
  });
});

describe("once who may be there changes", () => {
  it("nobody hears anything until they bring a new ticket, and who can't is out", async () => {
    const { url, installed } = await rooms({ answerMs: 120 });
    const [ana, ben, cy] = [join(url, "ana"), join(url, "ben"), join(url, "cy")];
    await until(() => [ana, ben, cy].every((member) => member.last("here")));
    // The folder this one is in changed.
    installed.changed(["folder:top"]);
    await until(() => [ana, ben, cy].every((member) => member.last("again")));
    await new Promise((resolve) => setTimeout(resolve, 5));
    ana.say({ ticket: signPlaceTicket(claims("ana"), key) });
    cy.say({ ticket: signPlaceTicket(claims("cy"), key) });
    await until(() => ana.heard.filter((message) => message.t === "here").length === 2 && cy.heard.filter((message) => message.t === "here").length === 2);
    // Whoever was back first is told when the other is back too.
    await until(() => ana.heard.some((message) => message.t === "in" && message.person.id === "cy-tab") || cy.heard.some((message) => message.t === "in" && message.person.id === "ana-tab" && cy.heard.indexOf(message) > 1));
    const before = ben.heard.length;
    ana.say({ f: { on: ["work:n1"] } });
    await until(() => cy.last("is"));
    expect(ben.heard.length).toBe(before);
    await until(() => ben.closed);
    expect(ben.closed).toBe(4003);
    await until(() => ana.last("out"));
    expect(ana.last("out").id).toBe("ben-tab");
  });

  it("a ticket from before no longer lets anyone in, or stay", async () => {
    const { url, installed } = await rooms();
    const old = Date.now() - 1_000;
    const ana = join(url, "ana");
    await until(() => ana.last("here"));
    installed.changed(["folder:f1"]);
    ana.say({ ticket: signPlaceTicket(claims("ana"), key, old) });
    const late = join(url, "ben", {}, old);
    await until(() => late.closed && ana.closed);
    expect(ana.closed).toBe(4003);
    expect(late.heard).toEqual([]);
  });

  it("asks everyone again after a while, whatever was heard", async () => {
    const { url } = await rooms({ askAgainMs: 30, answerMs: 40 });
    const ana = join(url, "ana");
    await until(() => ana.last("again"));
    await until(() => ana.closed);
    expect(ana.closed).toBe(4003);
  });
});
