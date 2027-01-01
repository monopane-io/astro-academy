/** Reads a `text/event-stream` answer as it comes: each event's name and its data, read as JSON. */
export async function readEvents(
	body: ReadableStream<Uint8Array>,
	// biome-ignore lint/suspicious/noExplicitAny: each event has its own shape
	onEvent: (name: string | undefined, data: any) => void,
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) return;
		buffer += decoder.decode(value, { stream: true });
		let end = buffer.indexOf("\n\n");
		while (end >= 0) {
			const event = buffer.slice(0, end);
			buffer = buffer.slice(end + 2);
			end = buffer.indexOf("\n\n");
			onEvent(
				/^event: (.*)$/m.exec(event)?.[1],
				JSON.parse(/^data: (.*)$/m.exec(event)?.[1] ?? "null"),
			);
		}
	}
}
