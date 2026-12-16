# comp335-final

### [link to render website](https://hunter-marcus-comp335-final-web.onrender.com/)

A file hosting website, similar to Google Drive or Dropbox

Users can create an account, upload and download files, organize them into folders, preview files
in the browser, and share files and folders with other users.

## Team
| Name | Responsibility |
|---|---|
| Hunter | Back-end |
| Marcus | Front-end |

## Tech Stack
- **Node.js + TypeScript**
- **Express**
- **PostgreSQL**

## Dependencies
| Dependency Name | What I used it for |
|---|---|
| `express` | web server |
| `pg` | postgres client |
| `express-session` | login sessions |
| `connect-pg-simple` | stores sessions in postgres so they survive server restarts |
| `bcryptjs` | hashing |
| `zod` | easy request body validation |
| `busboy` | parses file uploads as a stream, so files aren't fully loaded into memory on the server |
| `archiver` | streams folders as `.zip` downloads |
|---|---|
| `typescript` | the typescript language |
| `tsx` | runs typescript directly & auto-restarts on edits |
| `@types/*` | typescript type defs for other dependencies |

## Setup
1. Install **Node.js** and **PostgreSQL** (latest versions)
2. Create the database: ``createdb -U postgres <dbname>`` (you can change dbname in .env)
3. Copy ``.env.example`` to `.env` and fill it in like the following:
    ```
    DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/DB_NAME
    SESSION_SECRET=any-really-long-string
    ```
4. Setup the environment:
    ```bash
    npm install # installs dependencies
    npm run db:reset # resets the database (also creates any missing tables)
    ```
5. Start it: ``npm run dev``

## Backend (Hunter)
The backend is an express webserver written in typescript with postgres. It's split into one file per feature / area:
| File | What it does |
|---|---|
| ``index.ts`` | app setup, route setup, error handling |
| ``config.ts`` | reads .env and sets up the app's configuration |
| ``common.ts`` | database connection & transactions, shared types |
| ``permissions.ts`` | checks what a user can do with a node |
| ``auth.ts`` | register, login, logout, & sessions |
| ``files.ts`` | upload, download, preview, file chunking, chunk de-duplication
| ``nodes.ts`` | listing nodes within the root dir or a parent dir, renaming nodes, moving nodes, deleting nodes, zipping folders |
| ``sharing.ts`` | sharing nodes with other users |

Users log in with sessions stored in postgres, and passwords are hashed via bcrypt. Files and 
folders are stored together in a single "nodes" table in postgres, where each node points to 
its parent folder, so the whole file system is a tree. Sharing a folder, shares everything 
inside of it.

Uploads and downloads are streamed, so a file is never fully loaded into the server's memory. Any complex
actions like uploading a file or deleting a node are done within database transactions,
so if anything fails during upload (like file too large, over quota, duplicate name, or some other
upload failure) nothing is saved to the  database. Downloads also support HTTP Range requests, which send
only the part of the file that is asked for which lets video and audio previews seek in a certain part of
the video/audio without downloading the entire file.

File contents aren't stored within their node. When files are uploaded, they are split into 1 
megabyte chunks, and each chunk is stored in the "chunks" table in postgres keyed by the chunk's
SHA-256 hash. The "file_chunks" table stores which chunks actually make up a file, and in which order.

Before a chunk is stored, its hash is checked against existing chunks, and if an identical chunk
already exists, the data isn't stored again, and the already existing chunk's ref_count (how many 
files reference it) is incremented. So if users upload the same file, or similar files with chunks 
that align together, the data is only stored once. When a file is deleted, the chunk's ref_count is
decremented, and once a chunk's ref_count hits zero, the chunk is removed from the database.

## Frontend (Marcus)
The frontend webpages have a simpler dark theme design asthetic. Individual CSS files are used for each HTML 
page to make clear distinctions on what code effects which elements. Using bootstrap grids the "log in" and 
"Create an account" options on the front page will adjust with the webpage display size. 
Maintainging their uniformity whether the screen is large or small. Slight variations among fonts is 
also used between the headers, input fields, and buttons.

Once you create an account or log into an exising one you are brought to the drive storage page. 
It follows the same dark theme as the front page, maintaing a look of uniformity. Bootstrap grids are heavily 
utilized here to keep the webpage looking clean and adaptable with a variaty of screen sizes. The file upload 
and folder creation options are put together occupying one half of the top row. While you're account name, 
"log out" button, and used storage ammount sit opposite of it on the left half of the row. A small gap below 
it provides an unobtrusive and clear location where you can see your current directory. Error warnings will 
also display here. Below this gap is the next row containg a table for all your file information and options. 
Divided by a border is the next row containing files shared with you, and options for sharing files with other users. 

## AI Usage
- I used AI help plan out the project's feature set and figure out the order in which I should build the project.
- I used AI to help with using postgres, and writing sql against types and wanted functionality.
- I used AI (alongwith online documentation) to give me reference code for the more complicated components of the project 
  (streaming uploads, range requests, and zip file streaming)
- ~~I used AI to help write temporary front-end files to test my backend routes (which are present until the front-end is rewritten by Marcus)~~ I, Marcus, have taken care of this now. The frontend has been remade without the help of AI.
