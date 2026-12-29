// A small SCORM 1.2 package, made as a zip in memory, for the browser test
// of SCORM activities (tests/e2e/scorm.spec.ts). Its one page finds the
// SCORM API, says hello to the learner, and passes with a score of 90 when
// its button is pressed. As a course tool's packages do, it fills its window,
// keeps a bar of its own at the bottom, and has a tall slide (first) and a
// short one. "Complete" sets the status and saves nothing: only leaving does.
import { crc32 } from "node:zlib";

const manifest = (title) => `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="hello" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
  <organizations default="org"><organization identifier="org"><title>${title}</title>
    <item identifier="item" identifierref="res"><title>Hello</title></item>
  </organization></organizations>
  <resources><resource identifier="res" type="webcontent" adlcp:scormtype="sco" href="index.html"><file href="index.html"/></resource></resources>
</manifest>`;

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Hello</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px;min-height:100dvh;box-sizing:border-box;background:#f4f1ea;color:#222}button{font:inherit;padding:8px 16px}#slide{height:3000px}footer{position:fixed;inset:auto 0 0;padding:8px 32px;background:#fff}</style></head>
<body><h1>Hello, <span id="name"></span></h1><p id="state">Press the button to finish this package.</p><button id="finish" type="button">Finish</button>
<div id="slide"></div><footer><button id="next" type="button">Next</button> <button id="complete" type="button">Complete</button></footer>
<script>
function findAPI(w) { for (var n = 0; w && !w.API && w.parent && w.parent !== w && n < 10; n++) w = w.parent; return w && w.API; }
var api = findAPI(window);
api.LMSInitialize("");
document.getElementById("name").textContent = api.LMSGetValue("cmi.core.student_name") || "learner";
api.LMSSetValue("cmi.core.lesson_status", "incomplete");
api.LMSCommit("");
document.getElementById("next").addEventListener("click", function () {
	document.getElementById("slide").style.height = "0";
	window.scrollTo(0, 0);
});
document.getElementById("complete").addEventListener("click", function () { api.LMSSetValue("cmi.core.lesson_status", "completed"); });
document.getElementById("finish").addEventListener("click", function () {
	api.LMSSetValue("cmi.core.score.raw", "90");
	api.LMSSetValue("cmi.core.session_time", "00:01:30");
	api.LMSSetValue("cmi.core.lesson_status", "passed");
	api.LMSFinish("");
	document.getElementById("state").textContent = "Finished: passed with 90.";
});
</script></body></html>`;

/** A zip of these files, stored without compression. */
function zip(files) {
	const encoder = new TextEncoder();
	const parts = [];
	const central = [];
	let offset = 0;
	for (const [path, text] of files) {
		const name = encoder.encode(path);
		const data = encoder.encode(text);
		const crc = crc32(data);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x0800, 6);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(name.length, 26);
		const header = Buffer.alloc(46);
		header.writeUInt32LE(0x02014b50, 0);
		header.writeUInt16LE(20, 4);
		header.writeUInt16LE(20, 6);
		header.writeUInt16LE(0x0800, 8);
		header.writeUInt32LE(crc, 16);
		header.writeUInt32LE(data.length, 20);
		header.writeUInt32LE(data.length, 24);
		header.writeUInt16LE(name.length, 28);
		header.writeUInt32LE(offset, 42);
		parts.push(local, name, data);
		central.push(header, name);
		offset += local.length + name.length + data.length;
	}
	const size = central.reduce((sum, part) => sum + part.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(size, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, ...central, end]);
}

/** The package, titled `title` in its manifest. */
export function scormPackage(title = "Hello, SCORM") {
	return zip([
		["imsmanifest.xml", manifest(title)],
		["index.html", PAGE],
	]);
}
