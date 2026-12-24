# Moving from WordPress

1. In WordPress, choose **Tools**, **Export**, **All content**, and download the file.
2. For the pictures, copy the site's `wp-content/uploads` folder to this computer. A web host's file manager or a backup has it.
3. In the new site's folder, see what would come over. Nothing is written yet:

   ```bash
   node path/to/cms.inator/tools/cli.js import-wordpress export.xml --uploads uploads
   ```

4. Read what it says. "To look at by hand" lists what can't be carried over exactly, such as a plugin's own codes, forms, or tables with merged cells.
5. Run it again with `--write`, and look at the site with `serve`.

Drafts, private posts, and posts behind a password are left out. `--drafts` brings them, kept off the site, but anyone who can open the site's repository can
read them. Emails, login names, passwords, and comments are never copied.

It only adds files. If an article is already there it's left alone, so running it twice does no harm. `--addresses old-and-new.csv` lists each old address
beside its new one.

Old links keep working if the new site has the old one's name: each entry remembers its old address (`formerly`) and sends readers on to the new one. Keep
those lines. If the new site has another name, the old site has to send its visitors over itself, and the list says where to.

The export file itself holds emails, and comments with the addresses people wrote from. Don't put it in the site's repository.
