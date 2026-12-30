/**
 * A form that sends one large file: a SCORM package (PackageUpload) or a
 * video (VideoUpload), up to 500 MB. `data-send-file`, on the form's card or
 * in the form, names its file field. Before the page's own handling of forms
 * (capture), it asks this site for an upload address (`do=<name>-address`),
 * sends the file from the browser straight to Monopane, saying how far it has
 * got, then sends the form without it, with the upload's ID when the answer
 * gave one. A form with no file chosen is sent as it is.
 *
 * Imported for what it does: the listener is added once.
 */
import { sendZip } from "./send-zip";

document.addEventListener(
	"submit",
	async (event) => {
		const form = event.target as HTMLFormElement;
		const part =
			form.closest<HTMLElement>("[data-send-file]") ??
			form.querySelector<HTMLElement>("[data-send-file]");
		const name = part?.dataset.sendFile;
		if (!name || form.dataset.sent === "yes") return;
		const input = form.querySelector<HTMLInputElement>(`input[name="${name}"]`);
		const file = input?.files?.[0];
		if (!input || !file) return;
		event.preventDefault();
		event.stopPropagation();
		const status = form.querySelector<HTMLElement>("[data-send-progress]");
		const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
		const say = (text: string) => {
			if (!status) return;
			status.textContent = text;
			status.hidden = false;
		};
		if (button) button.disabled = true;
		try {
			say("Getting an upload address…");
			// The form's own fields say what it is for, never a file.
			const body = new FormData(form);
			for (const [key, value] of [...body]) if (typeof value !== "string") body.delete(key);
			body.set("do", `${name}-address`);
			body.set("fileName", file.name);
			body.set("size", String(file.size));
			const reply = await fetch(location.pathname, { method: "POST", body });
			const answer = (await reply.json().catch(() => null)) as {
				uploadId?: string;
				uploadUrl?: string;
				headers?: Record<string, string>;
				error?: string;
			} | null;
			if (!reply.ok || !answer?.uploadUrl) {
				throw new Error(answer?.error ?? "The upload could not start.");
			}
			await sendZip(answer.uploadUrl, answer.headers ?? {}, file, say);
			say(`Checking the ${name}…`);
			if (answer.uploadId) {
				const id = document.createElement("input");
				id.type = "hidden";
				id.name = "uploadId";
				id.value = answer.uploadId;
				form.append(id);
			}
			// The file is with Monopane: the form asks it to check it.
			form.dataset.sent = "yes";
			input.disabled = true;
			form.requestSubmit();
		} catch (failure) {
			say(failure instanceof Error ? failure.message : "The upload did not get through.");
			if (button) button.disabled = false;
		}
	},
	{ capture: true },
);
