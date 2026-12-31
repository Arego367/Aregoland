// 5530bh — THE NEWEST MLS EPOCH OF THE HOUSE, ON THE NODE (card 6.73, plan 4724p/x piece 8).
//
// A commit of the house's MLS group is relayed live only. A device that was
// away learns that it missed one from the answer to its join: our server names
// the newest epoch it saw in the house's `space-mls:` room (`mls_epoch`, 6832),
// and the device asks for the tree (use-mls-commit-receiver.ts). The node named
// none, so on its line alone a missed commit showed only at the next one.
//
// WHERE IT LEARNS THE NUMBER, as the server does (`learnMlsEpoch`):
//   * from every commit it relays in the room, takes from our server or sends
//     itself — the epoch stands in the frame in the clear;
//   * from a joiner, who names their own epoch (`mls_epoch` in `room_join`).
// Only upward. A member could name one too high: then devices ask for a tree
// nobody has, and the node's committer waits (node-mls-committer.js). When
// nobody backs the number, the committer takes it back here (5530dl, `reset`).
//
// WHAT IT KEEPS: one number, in the house tables (house-db.js), so a restarted
// node still knows it.

/** `db` is the node's house tables (house-db.js `db`). */
export function createHouseMlsEpoch({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_mls_epoch (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    epoch INTEGER NOT NULL
  )`);
  const get = db.prepare('SELECT epoch FROM node_mls_epoch WHERE id = 1');
  const put = db.prepare('INSERT OR REPLACE INTO node_mls_epoch (id, epoch) VALUES (1, ?)');
  const newest = () => get.get()?.epoch ?? null;
  const learn = (epoch) => {
    if (!Number.isSafeInteger(epoch) || epoch < 0) return;
    const known = newest();
    if (known === null || epoch > known) put.run(epoch);
  };
  return {
    newest,
    learn,
    /** 5530dl: nobody backed the number — back to `epoch`, the node's own. */
    reset(epoch) { if (Number.isSafeInteger(epoch) && epoch >= 0) put.run(epoch); },
    /** A frame of the house's MLS room: a commit names the epoch after it. */
    learnFrom(frame) { if (frame?.algo === 'mls-rfc9420-v1' && frame.kind === 'commit') learn(frame.epoch); },
  };
}
