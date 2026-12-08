/**
 * Sends a zip from the browser straight to Monopane's upload address, saying
 * how far it has got: a course package on its activity's page
 * (PackageUpload) and several at once on the import page.
 */
export function sendZip(
	address: string,
	headers: Record<string, string>,
	file: File,
	progress: (text: string) => void,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		request.open("PUT", address);
		// As Monopane's answer says: the address refuses the zip without them.
		for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
		request.upload.addEventListener("progress", (event) => {
			if (event.lengthComputable) {
				progress(`Uploading… ${Math.floor((event.loaded / event.total) * 100)}%`);
			}
		});
		request.addEventListener("load", () =>
			request.status >= 200 && request.status < 300
				? resolve()
				: reject(new Error(`The upload was refused (${request.status}).`)),
		);
		request.addEventListener("error", () => reject(new Error("The upload did not get through.")));
		request.send(file);
	});
}
