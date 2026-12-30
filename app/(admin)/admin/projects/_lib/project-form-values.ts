// 폼은 클라이언트 컴포넌트라 넘긴 필드가 모두 브라우저로 간다. 저장된 프로젝트에는 참여자의 연락처까지 있으므로
// 폼이 쓰는 값만 고른다.
import type { getProject } from '@/lib/server/fetcher/admin/get-project'

type SavedProject = NonNullable<Awaited<ReturnType<typeof getProject>>>

export type ProjectFormValues = ReturnType<typeof toProjectFormValues>

export function toProjectFormValues(project: SavedProject) {
  return {
    name: project.name,
    nameKo: project.nameKo,
    description: project.description,
    descriptionKo: project.descriptionKo,
    content: project.content,
    contentKo: project.contentKo,
    participantIds: project.usersToProjects.map(({ userId }) => userId),
    repoUrl: project.repoUrl,
    demoUrl: project.demoUrl,
    tags: project.projectsToTags.map(({ tag }) => tag.name),
    mainImage: project.mainImage,
    images: project.images,
  }
}
