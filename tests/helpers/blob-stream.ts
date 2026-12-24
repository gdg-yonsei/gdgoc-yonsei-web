// jsdom의 Blob에는 브라우저가 모두 지원하는 stream()이 없다. 업로드 전에 메타데이터를 빼는 코드가
// 쓰므로 테스트 환경에서만 채운다.
if (typeof Blob.prototype.stream !== 'function') {
  Blob.prototype.stream = function stream(this: Blob) {
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      start: async (controller) => {
        controller.enqueue(new Uint8Array(await this.arrayBuffer()))
        controller.close()
      },
    })
  }
}
