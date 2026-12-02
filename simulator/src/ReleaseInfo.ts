import type { LogicEditor } from "./LogicEditor"
import { getLang } from "./strings"

type Release = { version:string, date:string, title:string, changes:{kind:"feature"|"fix",text:string,en:string}[] }
type BuildInfo = { version:string, commit:string|null, dirty:boolean, builtAt:string|null, releases:Release[] }
declare const __LOGICA_BUILD_INFO__: BuildInfo
// The same immutable metadata is compiled into both bundles. No network lookup
// can accidentally label an old loaded JavaScript bundle with a newer version.
export const buildInfo: BuildInfo = typeof __LOGICA_BUILD_INFO__ === "undefined"
    ? {version:"dev",commit:null,dirty:true,builtAt:null,releases:[]}
    : __LOGICA_BUILD_INFO__

export function openReleaseDialog(editor: LogicEditor) {
    const host = editor.html.rootDiv
    if (host.querySelector(".logica-release-dialog")) return
    const fr = getLang() === "fr"
    const tr = (a:string,b:string) => fr ? a : b
    const dialog = document.createElement("dialog")
    dialog.className = "logica-release-dialog"
    const el = (tag:string,text?:string,cls?:string) => {
        const node = document.createElement(tag)
        if (text !== undefined) node.textContent = text
        if (cls) node.className = cls
        return node
    }
    const header = el("header")
    header.append(el("h2",tr("Logica — Versions et nouveautés","Logica — Versions and changes")))
    const close = document.createElement("button")
    close.type = "button"
    close.textContent = "×"
    close.setAttribute("aria-label",tr("Fermer","Close"))
    close.addEventListener("click",()=>dialog.close())
    header.append(close)
    const details = el("section",undefined,"logica-build-details")
    details.append(el("strong","v"+buildInfo.version),el("p",tr("Version chargée dans ce navigateur","Version loaded in this browser")))
    if (buildInfo.commit) {
        const link = document.createElement("a")
        link.href = "https://github.com/LuDoSniper/Logic-Circuit-Simulator/commit/" + buildInfo.commit
        link.target = "_blank"
        link.rel = "noopener noreferrer"
        link.textContent = buildInfo.commit.slice(0,12)
        link.title = buildInfo.commit
        details.append(el("span","Commit : "),link)
    } else details.append(el("p",tr("Commit non identifié","Commit unknown")))
    if (buildInfo.builtAt) details.append(el("p",tr("Compilé le : ","Built: ") + new Date(buildInfo.builtAt).toLocaleString(fr ? "fr-FR":"en-GB")))
    if (buildInfo.dirty) details.append(el("p",tr("Build local / modifications non commitées possibles","Local build / possible uncommitted changes")))
    const status = el("p",tr("Vérification du build servi…","Checking the served build…"))
    details.append(status)
    const history = el("section",undefined,"logica-release-history")
    for (const release of buildInfo.releases) {
        const entry = el("article")
        entry.append(el("h3","v"+release.version+" · "+release.date),el("p",fr ? release.title : "Release notes"))
        const list = el("ul")
        for (const change of release.changes) {
            const item = el("li")
            item.append(el("strong",change.kind === "fix" ? tr("Correctif","Fix") : tr("Nouveauté","Feature")),document.createTextNode(" — "+(fr ? change.text : change.en)))
            list.append(item)
        }
        entry.append(list); history.append(entry)
    }
    dialog.append(header,details,history)
    host.append(dialog)
    editor.setAccountDialogFocus(true)
    dialog.addEventListener("close",()=>{dialog.remove();editor.setAccountDialogFocus(false)},{once:true})
    try { dialog.showModal() } catch { dialog.remove();editor.setAccountDialogFocus(false);return }
    void fetch(new URL("simulator/lib/build-info.json",document.baseURI),{cache:"no-store"}).then(async response=>{
        if (!response.ok) throw new Error("Build info unavailable")
        const served = await response.json() as Partial<BuildInfo>
        if (!served.builtAt || !served.version) throw new Error("Invalid build info")
        if (served.builtAt === buildInfo.builtAt && served.commit === buildInfo.commit && served.version === buildInfo.version) {
            status.textContent = tr("Le navigateur utilise le build actuellement servi.","Browser is using the currently served build.")
        } else {
            status.textContent = tr("Un build différent est servi : v","A different build is served: v")+served.version+" ("+(served.commit?.slice(0,8)??"local")+")"+tr(". Sauvegarde puis actualise la page.",". Save and reload the page.")
        }
    }).catch(()=>{status.textContent=tr("Impossible de vérifier le build servi. La version affichée reste celle du code chargé.","Could not verify served build. Displayed version still identifies the loaded code.")})
}
