import 'server-only'

import { z } from 'zod'
import { confirmDeletePart } from '@/lib/mcp/confirmations'
import { defineTool, idOf } from '@/lib/mcp/registry'
import {
  generationArg,
  listArgs,
  listPage,
  patchWith,
} from '@/lib/mcp/tools/common'
import {
  createPart,
  deletePart,
  getPartDetail,
  listParts,
  partToInput,
  updatePart,
} from '@/lib/server/services/admin/parts'

const partId = z.number().int().positive().describe('Part id.')
const memberIds = z
  .array(z.string())
  .describe('User ids of the part members (from list_members).')
const doubleBoardMemberIds = z
  .array(z.string())
  .describe(
    'User ids of members whose primary part is elsewhere (double board).'
  )
const partFields = {
  name: z.string().describe('Part name, e.g. "Web".'),
  description: z.string().nullable().describe('Short description.'),
  displayOrder: z
    .number()
    .int()
    .describe('Sort order on the public site (lower first).'),
}

export const partTools = [
  defineTool({
    name: 'list_parts',
    title: 'List parts',
    description: 'Lists parts with their member counts.',
    scope: 'gyms:read',
    gate: [{ action: 'get', resource: 'partsPage' }],
    input: z.object(listArgs),
    run: (actor, input) =>
      listPage(
        listParts(actor, {
          generation: generationArg(actor, input.generationId),
        }),
        input.limit,
        input.cursor
      ),
  }),
  defineTool({
    name: 'get_part',
    title: 'Get part',
    description:
      'Returns a part with its members, their membership type and the version that update_part needs to replace the member lists.',
    scope: 'gyms:read',
    gate: [{ action: 'get', resource: 'partsPage' }],
    input: z.object({ partId }),
    run: (actor, input) => getPartDetail(actor, input.partId),
  }),
  defineTool({
    name: 'create_part',
    title: 'Create part',
    description:
      'Creates a part in a generation you manage. Unless you are a LEAD, you can only add approved members who share one of your generations or who belong to no generation yet.',
    scope: 'gyms:write',
    gate: [{ action: 'post', resource: 'parts' }],
    input: z.object({
      generationId: z.number().int().positive(),
      name: partFields.name,
      description: partFields.description.optional(),
      displayOrder: partFields.displayOrder.optional(),
      memberIds: memberIds.default([]),
      doubleBoardMemberIds: doubleBoardMemberIds.default([]),
    }),
    run: (actor, input) =>
      createPart(actor, {
        name: input.name,
        description: input.description ?? null,
        displayOrder: input.displayOrder,
        generationId: input.generationId,
        membersList: input.memberIds,
        doubleBoardMembersList: input.doubleBoardMemberIds,
      }),
    targetId: idOf,
  }),
  defineTool({
    name: 'update_part',
    title: 'Update part',
    description:
      'Updates a part. Send only the fields to change; member lists replace the current Primary/Secondary members when given, and need the version from the get_part call the lists are based on. Unless you are a LEAD, you can only add approved members who share one of your generations or who belong to no generation yet; current members can stay.',
    scope: 'gyms:write',
    annotations: { destructiveHint: true },
    gate: [{ action: 'put', resource: 'parts' }],
    input: z
      .object({
        partId,
        name: partFields.name.optional(),
        description: partFields.description.optional(),
        displayOrder: partFields.displayOrder.optional(),
        memberIds: memberIds.optional(),
        doubleBoardMemberIds: doubleBoardMemberIds.optional(),
        version: z
          .string()
          .optional()
          .describe(
            'Required with memberIds or doubleBoardMemberIds: the version get_part returned when you read the members.'
          ),
      })
      // 목록은 통째로 바뀐다. 모델이 언제 읽은 목록인지 알아야 그사이에 뺀 사람이 다시 들어가지 않는다.
      .refine(
        ({ memberIds: members, doubleBoardMemberIds: doubles, version }) =>
          version !== undefined || (!members && !doubles),
        {
          path: ['version'],
          message:
            'Call get_part first and pass its version together with the member lists.',
        }
      ),
    run: (
      actor,
      {
        partId: id,
        memberIds: members,
        doubleBoardMemberIds: doubles,
        ...patch
      }
    ) =>
      patchWith(
        getPartDetail(actor, id),
        partToInput,
        {
          ...patch,
          membersList: members,
          doubleBoardMembersList: doubles,
        },
        (input) => updatePart(actor, id, input)
      ),
    targetId: idOf,
  }),
  defineTool({
    name: 'delete_part',
    title: 'Delete part',
    description: 'Deletes a part (LEAD only). This cannot be undone.',
    scope: 'gyms:admin',
    gate: [{ action: 'delete', resource: 'parts' }],
    input: z.object({ partId }),
    confirmation: { action: 'deletePart', check: confirmDeletePart },
    run: (actor, input) => deletePart(actor, input.partId),
    targetId: idOf,
  }),
]
