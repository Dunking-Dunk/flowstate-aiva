import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { faceStill } from "@/core/faceStill";

describe("the still picture of the talking face", () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "aiva-still-"));

  it("is absent until the store puts a picture in data/avatar", () => {
    expect(faceStill(dir(), dir())).toBeNull();
  });

  it("is found as poster.jpg, poster.png or poster.webp, with the right type", () => {
    for (const [ext, type] of [[".jpg", "image/jpeg"], [".png", "image/png"], [".webp", "image/webp"]]) {
      const d = dir();
      fs.mkdirSync(path.join(d, "avatar"));
      fs.writeFileSync(path.join(d, "avatar", `poster${ext}`), "x");
      expect(faceStill(d, dir())?.type).toBe(type);
    }
  });

  it("ignores a folder of that name and other files", () => {
    const d = dir();
    fs.mkdirSync(path.join(d, "avatar", "poster.jpg"), { recursive: true });
    fs.writeFileSync(path.join(d, "avatar", "face.jpg"), "x");
    expect(faceStill(d, dir())).toBeNull();
  });

  it("uses the photo the renderer draws from when there is no poster, and the poster when there is one", () => {
    const d = dir();
    const faces = dir();
    fs.writeFileSync(path.join(faces, "face_square.png"), "x");
    expect(faceStill(d, faces)).toEqual({ file: path.join(faces, "face_square.png"), type: "image/png" });
    fs.mkdirSync(path.join(d, "avatar"));
    fs.writeFileSync(path.join(d, "avatar", "poster.jpg"), "x");
    expect(faceStill(d, faces)?.type).toBe("image/jpeg");
  });
});
