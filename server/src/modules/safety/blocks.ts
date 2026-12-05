import { Types, type ClientSession } from "mongoose";
import { READ_ONLY_MESSAGE } from "../../../../src/domain/safety";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import { BlockModel, ConversationModel } from "../../models/Marketplace";

type Id = Types.ObjectId | string;

export async function isBlockedBy(blockerId: Id, blockedId: Id, session?: ClientSession): Promise<boolean> {
  const blocker = new Types.ObjectId(String(blockerId));
  const blocked = new Types.ObjectId(String(blockedId));
  if (await BlockModel.exists({ blockerId: blocker, blockedId: blocked }).session(session ?? null)) return true;
  // Conversations blocked before blocks became per person.
  return Boolean(await ConversationModel.exists({
    participants: trusted({ $all: [blocker, blocked] }),
    blockedBy: blocker,
  }).session(session ?? null));
}

/** Only the blocked side loses the ability to write, and is not told why. */
export async function assertNotBlocked(writerId: Id, otherId: Id, session?: ClientSession): Promise<void> {
  if (await isBlockedBy(otherId, writerId, session)) throw new DomainError("forbidden", READ_ONLY_MESSAGE);
}
