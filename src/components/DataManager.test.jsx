import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  createContainerAt,
  deleteContainer,
  deleteFile,
  getContainedResourceUrlAll,
  getSolidDataset,
  getPodUrlAll,
  overwriteFile,
  saveAclFor,
} from "@inrupt/solid-client";
import session from "../solidSession";
import { applyDocumentTranslations, translateText } from "../i18n";
import DataManager from "./DataManager";

jest.mock("@inrupt/solid-client", () => ({
  getSolidDataset: jest.fn(),
  getPodUrlAll: jest.fn(),
  getContainedResourceUrlAll: jest.fn(),
  deleteFile: jest.fn(),
  deleteContainer: jest.fn(),
  createContainerAt: jest.fn(),
  overwriteFile: jest.fn(),
  getFileWithAcl: jest.fn(),
  getSolidDatasetWithAcl: jest.fn(),
  getResourceAcl: jest.fn(),
  hasResourceAcl: jest.fn(),
  hasAccessibleAcl: jest.fn(),
  createAclFromFallbackAcl: jest.fn(),
  setAgentResourceAccess: jest.fn(),
  getAgentResourceAccessAll: jest.fn(),
  saveAclFor: jest.fn(),
}));

jest.mock("../solidSession", () => ({
  __esModule: true,
  default: { fetch: jest.fn() },
}));

const WEB_ID = "https://pod.example/profile/card#me";
const ROOT_URL = "https://pod.example/";
const RESTRICTED_URL = `${ROOT_URL}restricted/`;

function datasetWith(...contained) {
  return { contained };
}

function mockHeadResponse() {
  return {
    headers: {
      get: jest.fn(() => null),
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function readBlobText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsText(blob);
  });
}

test("creating an existing name preserves it and keeps the input open to correct the name", async () => {
  const url = ROOT_URL + "notes.txt";
  getSolidDataset.mockResolvedValue(datasetWith(url));
  session.fetch.mockImplementation(async (resource, init = {}) => {
    if (init.method === "PUT") {
      expect(resource).toBe(url);
      expect(init.headers.get("If-None-Match")).toBe("*");
      return {ok:false,status:412};
    }
    return mockHeadResponse();
  });
  render(<DataManager webId={WEB_ID} />);
  await screen.findByText("notes.txt");
  fireEvent.click(screen.getByTitle("New file"));
  const input = screen.getByPlaceholderText("example.txt");
  fireEvent.change(input, {target:{value:"notes.txt"}});
  fireEvent.click(screen.getByRole("button", {name:"Create"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("A file with this name already exists.");
  expect(input).toHaveValue("notes.txt");
  expect(overwriteFile).not.toHaveBeenCalled();
});

test("editing a JSON label preserves the exact original number and whitespace", async () => {
  const url = ROOT_URL + "data.json";
  const source = '{"id":9007199254740993,  "name":"old"}\n';
  getSolidDataset.mockResolvedValue(datasetWith(url));
  session.fetch.mockImplementation(async (_url, init = {}) => init.method === "HEAD" ? mockHeadResponse() :
    {ok:true,headers:new Headers({"Content-Type":"application/json"}),text:async () => source});
  overwriteFile.mockResolvedValue({});
  const {container} = render(<DataManager webId={WEB_ID} />);
  fireEvent.click((await screen.findByText("data.json")).closest("tr"));
  fireEvent.click(screen.getByTitle("Preview"));
  fireEvent.click(await screen.findByRole("button",{name:"Edit file"}));
  const input = container.querySelector(".preview-editor");
  expect(input).toHaveValue(source);
  const edited = source.replace("old","new");
  fireEvent.change(input,{target:{value:edited}});
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  fireEvent.click(screen.getByRole("button",{name:"Edit file"}));
  expect(container.querySelector(".preview-editor")).toHaveValue(source);
  fireEvent.change(container.querySelector(".preview-editor"),{target:{value:edited}});
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  await waitFor(() => expect(overwriteFile).toHaveBeenCalled());
  expect(await readBlobText(overwriteFile.mock.calls[0][1])).toBe(edited);
});

async function confirmSelectedItemsDelete() {
  fireEvent.click(screen.getByTitle("Delete"));
  const confirmMessage = await screen.findByText(
    "This will permanently delete the selected items."
  );
  const confirmModal = confirmMessage.closest(".modal-box");
  fireEvent.click(within(confirmModal).getByRole("button", { name: "Delete" }));
}

beforeEach(() => {
  jest.clearAllMocks();
  window.history.replaceState(null, "", "/");
  getPodUrlAll.mockImplementation(async webId => [webId.split("profile/")[0]]);
  getContainedResourceUrlAll.mockImplementation((dataset) => dataset.contained || []);
  session.fetch.mockResolvedValue(mockHeadResponse());
});

test.each([
  [WEB_ID, ROOT_URL],
  ["https://server.example/solidtestpod/profile/card#me", "https://server.example/solidtestpod/"],
])("hides the internal statistics folder without accessing or modifying it for %s", async (webId, rootUrl) => {
  const statisticsUrl = `${rootUrl}statistics/`;
  const visibleFileUrl = `${rootUrl}statistics.json`;
  getSolidDataset.mockResolvedValue(datasetWith(
    statisticsUrl, statisticsUrl, `${rootUrl}documents/`, `${rootUrl}statistics-backup/`, visibleFileUrl
  ));

  render(<DataManager webId={webId} />);

  expect(await screen.findByRole("button", { name: "documents" })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: "Folder navigation" })).toHaveTextContent(rootUrl === ROOT_URL ? "pod" : "solidtestpod");
  expect(screen.queryByRole("button", { name: "statistics", exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "statistics-backup" })).toBeInTheDocument();
  expect(screen.getByText("statistics.json")).toBeInTheDocument();
  expect(getSolidDataset).toHaveBeenCalledTimes(1);
  expect(getSolidDataset).toHaveBeenCalledWith(rootUrl, expect.any(Object));
  expect(session.fetch).toHaveBeenCalledTimes(1);
  expect(session.fetch).toHaveBeenCalledWith(visibleFileUrl, expect.objectContaining({ method: "HEAD" }));
  expect(createContainerAt).not.toHaveBeenCalled();
  expect(overwriteFile).not.toHaveBeenCalled();
  expect(deleteFile).not.toHaveBeenCalled();
  expect(deleteContainer).not.toHaveBeenCalled();
  expect(saveAclFor).not.toHaveBeenCalled();
});

test("keeps user statistics subfolders navigable without folder HEAD requests", async () => {
  const documentsUrl = `${ROOT_URL}documents/`;
  const userStatisticsUrl = `${documentsUrl}statistics/`;
  const fileUrl = `${userStatisticsUrl}report.txt`;
  getSolidDataset.mockImplementation(async (url) => {
    if (url === ROOT_URL) return datasetWith(`${ROOT_URL}statistics/`, documentsUrl);
    if (url === documentsUrl) return datasetWith(userStatisticsUrl);
    if (url === userStatisticsUrl) return datasetWith(fileUrl);
    throw new Error(`Unexpected URL: ${url}`);
  });

  render(<DataManager webId={WEB_ID} />);
  fireEvent.click(await screen.findByRole("button", { name: "documents" }));
  fireEvent.click(await screen.findByRole("button", { name: "statistics", exact: true }));
  expect(await screen.findByText("report.txt")).toBeInTheDocument();
  expect(session.fetch).toHaveBeenCalledTimes(1);
  expect(session.fetch).toHaveBeenCalledWith(fileUrl, expect.objectContaining({ method: "HEAD" }));
});

test("finishes loading when only the hidden statistics folder exists", async () => {
  getSolidDataset.mockResolvedValue(datasetWith(`${ROOT_URL}statistics/`));
  render(<DataManager webId={WEB_ID} />);

  expect(await screen.findByRole("table")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "statistics", exact: true })).not.toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  expect(session.fetch).not.toHaveBeenCalled();
});

test("preserves file metadata while omitting folder metadata requests", async () => {
  const fileUrl = `${ROOT_URL}notes.txt`;
  getSolidDataset.mockResolvedValue(datasetWith(`${ROOT_URL}documents/`, fileUrl));
  session.fetch.mockResolvedValue({
    headers: { get: (header) => ({
      "Content-Length": "123",
      "Last-Modified": "Sun, 06 Sep 2026 13:17:49 GMT",
    }[header] || null) },
  });

  render(<DataManager webId={WEB_ID} />);
  const row = (await screen.findByText("notes.txt")).closest("tr");
  expect(within(row).getByText("123 B")).toBeInTheDocument();
  expect(row).toHaveTextContent(new Date("Sun, 06 Sep 2026 13:17:49 GMT").toLocaleString("en-GB", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }));
  expect(session.fetch).toHaveBeenCalledTimes(1);
  expect(session.fetch).toHaveBeenCalledWith(fileUrl, expect.objectContaining({ method: "HEAD" }));
});

test("translates the application loading copy while preserving the application name", () => {
  expect(translateText("Solid Data Manager", "de")).toBe("Solid Data Manager");
  expect(translateText("Loading your personal Pod workspace …", "de")).toBe(
    "Dein persönlicher Pod-Bereich wird geladen …"
  );
  expect(translateText("File preview", "de")).toBe("Dateivorschau");
  expect(translateText("Loading your personal file preview …", "de")).toBe(
    "Deine persönliche Dateivorschau wird geladen …"
  );
});

test("exposes the file-list loading state to assistive technology", async () => {
  const request = deferred();
  getSolidDataset.mockReturnValue(request.promise);

  const { container } = render(<DataManager webId={WEB_ID} />);

  const heading = await screen.findByRole("heading", {
    name: "Solid Data Manager",
    level: 1,
  });
  const loadingState = heading.closest(".sdm-content-loader");
  expect(loadingState?.tagName).toBe("MAIN");
  expect(loadingState).toHaveAttribute("aria-busy", "true");
  expect(loadingState).toHaveClass("sdm-content-loader--files");
  const status = within(loadingState).getByRole("status");
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(status).toHaveTextContent("Loading your personal Pod workspace …");
  expect(within(loadingState).getAllByRole("status")).toHaveLength(1);
  expect(within(loadingState).getByRole("progressbar")).toHaveAttribute(
    "aria-label",
    "Loading your personal Pod workspace …"
  );
  expect(container.querySelector(".sdm-content-loader__eyebrow"))
    .not.toBeInTheDocument();

  await act(async () => {
    request.resolve(datasetWith());
    await request.promise;
  });

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", { name: "Solid Data Manager", level: 1 })
    ).not.toBeInTheDocument();
  });
});

test("keeps preview metadata visible while exposing a compact preview loader", async () => {
  const fileUrl = `${ROOT_URL}notes.txt`;
  const previewRequest = deferred();
  getSolidDataset.mockResolvedValue(datasetWith(fileUrl));
  session.fetch.mockImplementation((_input, init = {}) => {
    if (init.method === "HEAD") return Promise.resolve(mockHeadResponse());
    return previewRequest.promise;
  });

  render(<DataManager webId={WEB_ID} />);

  const fileName = await screen.findByText("notes.txt");
  fireEvent.click(fileName.closest("tr"));
  fireEvent.click(screen.getByTitle("Preview"));

  const loadingState = await screen.findByRole("status");
  expect(loadingState).toHaveTextContent(
    "Loading your personal file preview …"
  );
  const previewModal = loadingState.closest(".preview-modal");
  expect(loadingState.closest(".sdm-content-loader")).toHaveClass(
    "sdm-content-loader--preview"
  );
  expect(within(previewModal).getByText("File preview")).toBeInTheDocument();
  expect(within(previewModal).getByText("Name:")).toBeInTheDocument();
  expect(within(previewModal).getByText("notes.txt")).toBeInTheDocument();

  await act(async () => {
    previewRequest.resolve({
      ok: true,
      text: jest.fn().mockResolvedValue("Preview content"),
    });
    await previewRequest.promise;
  });

  expect(await screen.findByText("Preview content")).toBeInTheDocument();
  expect(
    screen.queryByRole("status")
  ).not.toBeInTheDocument();
});

test("previews, edits, and saves the complete content of a large Turtle file", async () => {
  const fileUrl = `${ROOT_URL}latest.ttl`;
  const fullContent = `@prefix example: <https://example.com/>.\n<#resource> example:value "${"x".repeat(6000)}".\n# complete`;
  const editedContent = `${fullContent}\n# edited`;
  let storedContent = fullContent;
  let previewReads = 0;
  const previewRequest = deferred();
  const saveRequest = deferred();
  getSolidDataset.mockResolvedValue(datasetWith(fileUrl));
  session.fetch.mockImplementation((input, init = {}) => {
    expect(input).toBe(fileUrl);
    if (init.method === "HEAD") return Promise.resolve(mockHeadResponse());
    previewReads += 1;
    if (previewReads === 1) return previewRequest.promise;
    return Promise.resolve({
      ok: true,
      text: jest.fn().mockImplementation(() => Promise.resolve(storedContent)),
    });
  });
  overwriteFile.mockReturnValue(saveRequest.promise);

  const { container } = render(<DataManager webId={WEB_ID} />);

  const fileName = await screen.findByText("latest.ttl");
  fireEvent.click(fileName.closest("tr"));
  fireEvent.click(screen.getByTitle("Preview"));

  await act(async () => {
    previewRequest.resolve({
      ok: true,
      text: jest.fn().mockResolvedValue(fullContent),
    });
    await previewRequest.promise;
  });

  await waitFor(() => {
    expect(container.querySelector(".preview-code")).toHaveTextContent("# complete");
  });
  expect(container.querySelector(".preview-code")?.textContent).toBe(fullContent);

  fireEvent.click(screen.getByRole("button", { name: "Edit file" }));
  const editor = container.querySelector(".preview-editor");
  expect(editor).toHaveValue(fullContent);
  fireEvent.change(editor, { target: { value: editedContent } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(overwriteFile).toHaveBeenCalledTimes(1));
  const [savedUrl, savedBlob, options] = overwriteFile.mock.calls[0];
  expect(savedUrl).toBe(fileUrl);
  expect(options.contentType).toBe("text/turtle");
  expect(options.fetch).toEqual(expect.any(Function));
  expect(await readBlobText(savedBlob)).toBe(editedContent);
  storedContent = editedContent;
  await act(async () => {
    saveRequest.resolve();
    await saveRequest.promise;
  });
  await waitFor(() => {
    expect(previewReads).toBe(2);
    expect(container.querySelector(".preview-code")?.textContent).toBe(editedContent);
  });
});

test("keeps the parent breadcrumb and listing when opening a folder returns 403", async () => {
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) return Promise.reject({ statusCode: 403 });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  const { container } = render(<DataManager webId={WEB_ID} />);

  fireEvent.click(await screen.findByRole("button", { name: "restricted" }));

  expect(
    await screen.findByText(
      "Access denied (403). You do not have permission to open this folder."
    )
  ).toBeInTheDocument();

  const breadcrumb = container.querySelector(".data-manager-main .crumb");
  expect(breadcrumb).toHaveTextContent("pod");
  expect(breadcrumb).not.toHaveTextContent("restricted");
  expect(screen.getByRole("button", { name: "restricted" })).toBeInTheDocument();
});

test("reports a static translatable message for an unexpected folder error", async () => {
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) {
      return Promise.reject(new Error("Network connection lost"));
    }
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  render(<DataManager webId={WEB_ID} />);

  fireEvent.click(await screen.findByRole("button", { name: "restricted" }));

  expect(
    await screen.findByText(
      "Opening folder failed. Please try again or check your connection."
    )
  ).toBeInTheDocument();
  expect(screen.queryByText(/Network connection lost/)).not.toBeInTheDocument();
});

test("ignores a stale folder response after the WebID changes", async () => {
  const nextWebId = "https://other-pod.example/profile/card#me";
  const nextRootUrl = "https://other-pod.example/";
  const nextItemUrl = `${nextRootUrl}current.txt`;
  const staleItemUrl = `${RESTRICTED_URL}stale.txt`;
  const staleRequest = deferred();

  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) return staleRequest.promise;
    if (url === nextRootUrl) return Promise.resolve(datasetWith(nextItemUrl));
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  const { rerender } = render(<DataManager webId={WEB_ID} />);
  fireEvent.click(await screen.findByRole("button", { name: "restricted" }));

  rerender(<DataManager webId={nextWebId} />);
  expect(await screen.findByText("current.txt")).toBeInTheDocument();

  await act(async () => {
    staleRequest.resolve(datasetWith(staleItemUrl));
    await staleRequest.promise;
  });

  expect(screen.getByText("current.txt")).toBeInTheDocument();
  expect(screen.queryByText("stale.txt")).not.toBeInTheDocument();
  expect(
    screen.queryByText("Opening folder failed. Please try again or check your connection.")
  ).not.toBeInTheDocument();
});

test("does not delete a container when its contents cannot be read", async () => {
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) {
      return Promise.reject({ response: { status: 403 } });
    }
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  render(<DataManager webId={WEB_ID} />);

  const folderName = await screen.findByText("restricted");
  fireEvent.click(folderName.closest("tr"));
  await confirmSelectedItemsDelete();

  expect(
    await screen.findByText(
      "Access denied (403). You do not have permission to delete the selected items."
    )
  ).toBeInTheDocument();
  await waitFor(() => {
    const rootReads = getSolidDataset.mock.calls.filter(([url]) => url === ROOT_URL);
    expect(rootReads).toHaveLength(2);
  });
  expect(deleteContainer).not.toHaveBeenCalled();
  expect(deleteFile).not.toHaveBeenCalled();
});

test("reloads the parent after a later item fails following a successful delete", async () => {
  const fileUrl = `${ROOT_URL}already-deleted.txt`;
  let rootReads = 0;
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) {
      rootReads += 1;
      return Promise.resolve(
        rootReads === 1
          ? datasetWith(fileUrl, RESTRICTED_URL)
          : datasetWith(RESTRICTED_URL)
      );
    }
    if (url === RESTRICTED_URL) return Promise.reject({ statusCode: 403 });
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  render(<DataManager webId={WEB_ID} />);

  const fileName = await screen.findByText("already-deleted.txt");
  const folderName = screen.getByText("restricted");
  fireEvent.click(fileName.closest("tr"));
  fireEvent.click(folderName.closest("tr"), { ctrlKey: true });
  await confirmSelectedItemsDelete();

  expect(
    await screen.findByText(
      "Access denied (403). You do not have permission to delete the selected items."
    )
  ).toBeInTheDocument();
  expect(deleteFile).toHaveBeenCalledWith(fileUrl, expect.any(Object));
  expect(rootReads).toBe(2);
  expect(screen.queryByText("already-deleted.txt")).not.toBeInTheDocument();
  expect(screen.getByText("restricted")).toBeInTheDocument();
});

test.each([
  ["another origin", "https://evil.example/secret.ttl"],
  ["a same-origin sibling", `${ROOT_URL}outside/secret.ttl`],
])("refuses to delete an ldp:contains target from %s", async (_label, unsafeUrl) => {
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) return Promise.resolve(datasetWith(unsafeUrl));
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  render(<DataManager webId={WEB_ID} />);

  const folderName = await screen.findByText("restricted");
  fireEvent.click(folderName.closest("tr"));
  await confirmSelectedItemsDelete();

  expect(
    await screen.findByText(
      "Delete stopped because a folder contains an invalid resource reference."
    )
  ).toBeInTheDocument();
  expect(deleteFile).not.toHaveBeenCalled();
  expect(deleteContainer).not.toHaveBeenCalled();
});

test("uses the visited set to delete duplicate contained resources only once", async () => {
  const duplicateUrl = `${RESTRICTED_URL}duplicate.ttl`;
  getSolidDataset.mockImplementation((url) => {
    if (url === ROOT_URL) return Promise.resolve(datasetWith(RESTRICTED_URL));
    if (url === RESTRICTED_URL) {
      return Promise.resolve(datasetWith(duplicateUrl, duplicateUrl));
    }
    return Promise.reject(new Error(`Unexpected URL: ${url}`));
  });

  render(<DataManager webId={WEB_ID} />);

  const folderName = await screen.findByText("restricted");
  fireEvent.click(folderName.closest("tr"));
  await confirmSelectedItemsDelete();

  await waitFor(() => {
    expect(deleteContainer).toHaveBeenCalledWith(RESTRICTED_URL, expect.any(Object));
  });
  expect(deleteFile).toHaveBeenCalledTimes(1);
  expect(deleteFile).toHaveBeenCalledWith(duplicateUrl, expect.any(Object));
  expect(deleteFile.mock.invocationCallOrder[0]).toBeLessThan(
    deleteContainer.mock.invocationCallOrder[0]
  );
});

test("keeps exact folder and file names when changing language and navigating", async () => {
  const folder = ROOT_URL + "Settings/";
  const file = folder + "Profile";
  getSolidDataset.mockImplementation(async url => {
    if (url === ROOT_URL) return datasetWith(folder, ROOT_URL + "settings/", ROOT_URL + "Speichern");
    if (url === folder) return datasetWith(file);
    throw new Error("Unexpected URL: " + url);
  });
  const { container } = render(<DataManager webId={WEB_ID} />);
  await screen.findByRole("button", { name: "Settings", exact: true });
  act(() => applyDocumentTranslations("de", container));
  expect(screen.getByRole("button", { name: "Settings", exact: true })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "settings", exact: true })).toBeInTheDocument();
  expect(screen.getByText("Speichern", { selector: ".file-name-text" })).toBeInTheDocument();
  expect(container.querySelector(".data-manager-main .crumb")).toHaveTextContent("pod");
  fireEvent.click(screen.getByRole("button", { name: "Settings", exact: true }));
  await screen.findByText("Profile", { selector: ".file-name-text" });
  for (const language of ["de", "en"]) {
    act(() => applyDocumentTranslations(language, container));
    expect(screen.getByText("Profile", { selector: ".file-name-text" })).toBeInTheDocument();
    expect(container.querySelector(".data-manager-main .crumb")).toHaveTextContent("podSettings");
  }
  expect(getSolidDataset).toHaveBeenLastCalledWith(folder, expect.any(Object));
  expect(session.fetch).toHaveBeenCalledWith(file, expect.objectContaining({ method: "HEAD" }));
  expect(overwriteFile).not.toHaveBeenCalled();
  expect(createContainerAt).not.toHaveBeenCalled();
});

test("checkboxes allow independent multi-selection without opening folders or changing files", async () => {
  getSolidDataset.mockResolvedValue(datasetWith(ROOT_URL + "one.txt", ROOT_URL + "folder/"));
  render(<DataManager webId={WEB_ID} />);
  const first = await screen.findByRole("checkbox", { name: "Select: one.txt" });
  const second = screen.getByRole("checkbox", { name: "Select: folder" });
  fireEvent.click(first);fireEvent.click(second);
  expect(first).toBeChecked();expect(second).toBeChecked();
  expect(screen.getByText("selected").parentElement).toHaveTextContent("2 selected");
  fireEvent.click(second);expect(first).toBeChecked();expect(second).not.toBeChecked();
  expect(getSolidDataset).toHaveBeenCalledTimes(1);expect(overwriteFile).not.toHaveBeenCalled();
});
test("empty folders and empty search results explain the next step", async () => {
  getSolidDataset.mockResolvedValue(datasetWith());render(<DataManager webId={WEB_ID} />);
  expect(await screen.findByText("This folder is empty")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "missing" } });
  expect(screen.getByText("No matching files")).toBeInTheDocument();
  expect(screen.getByText("Try another search term.")).toBeInTheDocument();
});

test('a URI opens a folder on a storage host separate from the identity provider without writes', async () => {
  const root = 'https://storage.example/alice/';
  getPodUrlAll.mockResolvedValue([root]);
  getSolidDataset.mockResolvedValue(datasetWith(root + 'documents/notes.txt'));
  window.history.replaceState(null, '', '/?uri=' + encodeURIComponent(root + 'documents/'));
  render(<DataManager webId="https://id.example/alice#me" />);
  expect(await screen.findByText('notes.txt')).toBeInTheDocument();
  expect(getSolidDataset).toHaveBeenCalledWith(root + 'documents/', expect.any(Object));
  expect(screen.getByRole('navigation', { name: 'Folder navigation' })).toHaveTextContent('alice');
  expect(createContainerAt).not.toHaveBeenCalled(); expect(saveAclFor).not.toHaveBeenCalled(); expect(overwriteFile).not.toHaveBeenCalled();
});

test('a file URI opens the containing folder and selects the file without downloading it', async () => {
  const file = ROOT_URL + 'documents/my%20notes.csv';
  getSolidDataset.mockResolvedValue(datasetWith(file, ROOT_URL + 'documents/other.txt'));
  session.fetch.mockImplementation(async url => ({ ...mockHeadResponse(), ok: true, status: 200, url }));
  render(<DataManager webId={WEB_ID} uri={file} />);
  const row = (await screen.findByText('my notes.csv')).closest('tr');
  expect(row).toHaveClass('row-selected');
  expect(within(row).getByRole('checkbox')).toBeChecked();
  expect(getSolidDataset).toHaveBeenCalledWith(ROOT_URL + 'documents/', expect.any(Object));
  expect(session.fetch.mock.calls.every(([, init]) => init.method === 'HEAD')).toBe(true);
  expect(saveAclFor).not.toHaveBeenCalled(); expect(overwriteFile).not.toHaveBeenCalled();
});

test('inaccessible deep links show an error and do not expose creation actions for an unresolved folder', async () => {
  session.fetch.mockResolvedValue({ ...mockHeadResponse(), ok: false, status: 403 });
  render(<DataManager webId={WEB_ID} uri={ROOT_URL + 'private.csv'} />);
  expect(await screen.findByText('Access denied (403). You do not have permission to open this resource.')).toBeInTheDocument();
  expect(screen.getByTitle('New file')).toBeDisabled();
  expect(screen.getByTitle('New folder')).toBeDisabled();
  expect(screen.getByTitle('Upload file')).toBeDisabled();
  expect(getSolidDataset).not.toHaveBeenCalled(); expect(saveAclFor).not.toHaveBeenCalled();
});

test('popstate opens another linked folder without retaining the previous listing', async () => {
  getSolidDataset.mockImplementation(async url => datasetWith(url + 'entry.txt'));
  render(<DataManager webId={WEB_ID} />);
  await screen.findByText('entry.txt');
  window.history.pushState(null, '', '/?uri=' + encodeURIComponent(ROOT_URL + 'other/'));
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await waitFor(() => expect(getSolidDataset).toHaveBeenLastCalledWith(ROOT_URL + 'other/', expect.any(Object)));
  expect(await screen.findByRole('navigation', { name: 'Folder navigation' })).toHaveTextContent('other');
});

test('keeps breadcrumbs safe while storage discovery has finished but the first folder is still loading', async () => {
  const request = deferred();
  getSolidDataset.mockReturnValue(request.promise);
  const view = render(<DataManager webId={WEB_ID} />);
  await waitFor(() => expect(getSolidDataset).toHaveBeenCalled());
  view.rerender(<DataManager webId={WEB_ID} headerUser={{ name: 'Updated profile' }} />);
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  await act(async () => { request.resolve(datasetWith()); await request.promise; });
  expect(await screen.findByRole('table')).toBeInTheDocument();
});

test('drag-and-drop reports each failure instead of silently swallowing it', async () => {
  getSolidDataset.mockResolvedValue(datasetWith());
  session.fetch.mockImplementation(async (url, init) => init.method === 'PUT'
    ? { ok: false, status: 403, headers: new Headers() } : mockHeadResponse());
  render(<DataManager webId={WEB_ID} />);
  await waitFor(() => expect(screen.getByTitle('Upload file')).toBeEnabled());
  fireEvent.drop(window, { dataTransfer: { files: [new File(['data'], 'denied.csv')] } });
  expect(await screen.findByText('Upload denied (403). You do not have write permission for this folder.')).toBeInTheDocument();
  expect(screen.getByText('denied.csv')).toBeInTheDocument();
  expect(saveAclFor).not.toHaveBeenCalled();
  expect(deleteFile).not.toHaveBeenCalled();
});

test('selected uploads show progress, serialize the batch and verify saved sizes', async () => {
  getSolidDataset.mockResolvedValue(datasetWith());
  const pending = deferred(); let first = true;
  session.fetch.mockImplementation(async (url, init) => {
    if (init.method === 'PUT') {
      if (first) { first = false; return pending.promise; }
      return { ok: true, status: 201, headers: new Headers() };
    }
    return { ok: true, status: 200, headers: new Headers({ 'Content-Length': '4' }) };
  });
  render(<DataManager webId={WEB_ID} />);
  await waitFor(() => expect(screen.getByTitle('Upload file')).toBeEnabled());
  let picker;
  const originalCreate = document.createElement.bind(document);
  const createSpy = jest.spyOn(document, 'createElement').mockImplementation((...args) => {
    const element = originalCreate(...args);
    if (args[0] === 'input') { picker = element; element.click = jest.fn(); }
    return element;
  });
  fireEvent.click(screen.getByTitle('Upload file')); createSpy.mockRestore();
  expect(picker.multiple).toBe(true);
  act(() => { picker.onchange({ target: { files: [new File(['data'], 'one.csv'), new File(['data'], 'two.csv')] } }); });
  expect(await screen.findByText('Uploading...')).toBeInTheDocument();
  expect(screen.getByTitle('Upload file')).toBeDisabled();
  expect(session.fetch.mock.calls.filter(([,options]) => options.method === 'PUT')).toHaveLength(1);
  await act(async () => pending.resolve({ ok: true, status: 201, headers: new Headers() }));
  await waitFor(() => expect(screen.getAllByText('Upload completed and size verified.')).toHaveLength(2));
  expect(session.fetch.mock.calls.filter(([,options]) => options.method === 'PUT')).toHaveLength(2);
  expect(saveAclFor).not.toHaveBeenCalled();
});


describe("authenticated media previews", () => {
  const oldCreate = URL.createObjectURL;
  const oldRevoke = URL.revokeObjectURL;
  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => "blob:private-preview");
    URL.revokeObjectURL = jest.fn();
  });
  afterAll(() => {
    URL.createObjectURL = oldCreate;
    URL.revokeObjectURL = oldRevoke;
  });
  function mediaResponse(type = "application/octet-stream") {
    return { ok: true, headers: new Headers({ "Content-Type": type }),
      blob: jest.fn().mockResolvedValue(new Blob([new Uint8Array([137, 80, 78, 71])], { type })),
      text: jest.fn() };
  }
  async function open(name, response) {
    const url = ROOT_URL + name;
    getSolidDataset.mockResolvedValue(datasetWith(url));
    session.fetch.mockImplementation((_url, init = {}) => init.method === "HEAD" ? Promise.resolve(mockHeadResponse()) : Promise.resolve(response));
    const view = render(<DataManager webId={WEB_ID} />);
    fireEvent.click((await screen.findByText(name)).closest("tr"));
    await act(async () => { fireEvent.click(screen.getByTitle("Preview")); });
    return view;
  }
  test("renders private PNG bytes as an image and releases its Blob URL on close", async () => {
    const response = mediaResponse();
    await open("photo.PNG", response);
    const image = await screen.findByRole("img", { name: "photo.PNG" });
    expect(image).toHaveAttribute("src", "blob:private-preview");
    expect(URL.createObjectURL.mock.calls[0][0].type).toBe("image/png");
    expect(response.text).not.toHaveBeenCalled();
    expect(session.fetch).toHaveBeenCalledWith(ROOT_URL + "photo.PNG", expect.objectContaining({ signal: expect.any(AbortSignal), cache: "no-store" }));
    expect(screen.queryByRole("button", { name: "Edit file" })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Preview" })).getByRole("button", { name: "Close" }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-preview");
    expect(overwriteFile).not.toHaveBeenCalled();
    expect(saveAclFor).not.toHaveBeenCalled();
  });
  test.each([["route.mp4", "application/octet-stream"], ["route.webm", "video/webm"], ["recording", "video/mp4"]])("offers video controls for %s without treating it as editable text", async (name, type) => {
    const response = mediaResponse(type);
    const { container, unmount } = await open(name, response);
    await waitFor(() => expect(container.querySelector("video")).toBeInTheDocument());
    const video = container.querySelector("video");
    expect(video).toHaveAttribute("src", "blob:private-preview");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("autoplay");
    expect(screen.queryByRole("button", { name: "Edit file" })).not.toBeInTheDocument();
    expect(response.text).not.toHaveBeenCalled();
    unmount();expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:private-preview");
  });
  test("explains unsupported codecs and retains the download action", async () => {
    const { container } = await open("clip.mov", mediaResponse("video/quicktime"));
    await waitFor(() => expect(container.querySelector("video")).toBeInTheDocument());
    fireEvent.error(container.querySelector("video"));
    expect(await screen.findByText("This browser cannot play this video format. Download it to open it in another application.")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(container.querySelector(".preview-code")).not.toBeInTheDocument();
  });
  test("aborts a closed preview and ignores its late media response when another file is opened", async () => {
    const pending = deferred(), first = mediaResponse(), second = mediaResponse();
    first.blob.mockReturnValue(pending.promise);
    await open("first.png", first);
    await waitFor(() => expect(first.blob).toHaveBeenCalled());
    const signal = session.fetch.mock.calls.find(([,init]) => init.method !== "HEAD")[1].signal;
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(signal.aborted).toBe(true);
    session.fetch.mockImplementation((_url, init = {}) => init.method === "HEAD" ? Promise.resolve(mockHeadResponse()) : Promise.resolve(second));
    fireEvent.click(screen.getByTitle("Preview"));
    await screen.findByRole("img", { name: "first.png" });
    await act(async () => { pending.resolve(new Blob(["old media"])); await pending.promise; });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "first.png" })).toHaveAttribute("src", "blob:private-preview");
  });
  test("does not offer to edit an error response after a denied preview", async () => {
    await open("private.txt", { ok: false, status: 403, text: jest.fn() });
    expect(await screen.findByText("Preview denied (403). You do not have read permission for this file.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit file" })).not.toBeInTheDocument();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(overwriteFile).not.toHaveBeenCalled();
  });
  test("keeps unknown binary formats out of the text editor", async () => {
    const response = mediaResponse("application/pdf");
    await open("document.pdf", response);
    expect(await screen.findByText("No preview is available for this file type. Download the file to open it.")).toBeInTheDocument();
    expect(response.text).not.toHaveBeenCalled();
    expect(response.blob).not.toHaveBeenCalled();
  });
});
