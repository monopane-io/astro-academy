/**
 * Several SCORM packages from one form (`[data-package-import]`): the import
 * page's and the course pages' "from SCORM" forms, and the zip of an old
 * course to rebuild. Before the page's own
 * handling of forms (capture), it asks this site for the upload addresses
 * with the form's other fields, sends each zip to Monopane with `sendZip`,
 * then sends the form, which asks Monopane to check them all. With a
 * `PackageOrder` list in the form, the zips go in its order.
 *
 * Imported for what it does: the listener is added once.
 */
import { sendZip } from "./send-zip";

document.addEventListener(
	"submit",
	async (event) => {
		const form = event.target as HTMLFormElement;
		if (!form.closest("[data-package-import]") || form.dataset.sent === "yes") return;
		event.preventDefault();
		event.stopPropagation();
		const input = form.querySelector<HTMLInputElement>('input[type="file"]');
		const status = form.querySelector<HTMLElement>("[data-package-progress]");
		const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
		const job = form.querySelector<HTMLInputElement>('input[name="job"]');
		const chosen = [...(input?.files ?? [])];
		const order = [...form.querySelectorAll<HTMLElement>("[data-package-order] [data-file]")];
		const files = order.length
			? order.map((row) => chosen[Number(row.dataset.file)] as File)
			: chosen;
		const say = (text: string) => {
			if (!status) return;
			status.textContent = text;
			status.hidden = false;
		};
		if (!input || !job || files.length === 0) return;
		if (button) button.disabled = true;
		try {
			say("Getting upload addresses…");
			const body = new FormData(form);
			body.delete(input.name);
			body.set("do", "package-addresses");
			body.set(
				"packages",
				JSON.stringify(files.map((file) => ({ name: file.name, size: file.size }))),
			);
			const reply = await fetch(location.pathname + location.search, { method: "POST", body });
			const answer = (await reply.json().catch(() => null)) as {
				job?: { id: string };
				uploads?: { uploadUrl: string; headers?: Record<string, string> }[];
				error?: string;
			} | null;
			if (!reply.ok || !answer?.job || !answer.uploads) {
				throw new Error(answer?.error ?? "The upload could not start.");
			}
			for (const [index, file] of files.entries()) {
				const upload = answer.uploads[index];
				if (!upload) continue;
				// One that does not get through is reported with the others.
				await sendZip(upload.uploadUrl, upload.headers ?? {}, file, (text) =>
					say(`${file.name} (${index + 1} of ${files.length}): ${text}`),
				).catch(() => undefined);
			}
			say("Checking what arrived…");
			job.value = answer.job.id;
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
