import 'server-only'

import type { ToolDefinition } from '@/lib/mcp/registry'
import { analyticsTools } from '@/lib/mcp/tools/analytics'
import { whoami } from '@/lib/mcp/tools/context'
import { generationTools } from '@/lib/mcp/tools/generations'
import { imageTools } from '@/lib/mcp/tools/images'
import { memberTools, profileTools } from '@/lib/mcp/tools/members'
import { partTools } from '@/lib/mcp/tools/parts'
import { projectTools } from '@/lib/mcp/tools/projects'
import { sessionTools } from '@/lib/mcp/tools/sessions'

// 가입 대기 목록의 이름·이메일·이미지는 승인 전 가입자가 정한 값이다. 누구나 가입할 수 있어 외부 입력으로 표시한다.
const UNTRUSTED_OUTPUT: Record<string, string> = {
  list_pending_members:
    'names, emails and profile images of people who signed up but are not approved',
}

/** 등록 순서가 도구 목록 순서다. `whoami`를 맨 앞에 둔다. */
export const ALL_TOOLS: ToolDefinition[] = [
  whoami,
  ...generationTools,
  ...partTools,
  ...memberTools,
  ...profileTools,
  ...projectTools,
  ...sessionTools,
  ...imageTools,
  ...analyticsTools,
].map((tool) =>
  tool.name in UNTRUSTED_OUTPUT
    ? { ...tool, untrustedOutput: UNTRUSTED_OUTPUT[tool.name] }
    : tool
)
