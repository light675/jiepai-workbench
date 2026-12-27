using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("节拍 · Windows 独立验收样例")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace Jiepai.Samples
{
    // A fixed Windows application. It accepts no input, paths, links or commands.
    internal static class WindowsSmoke
    {
        private static int checks;
        private static void Expect(bool value)
        {
            if (!value) throw new InvalidDataException();
            checks++;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length != 0 || !Environment.UserInteractive) return 20;
            var file = Path.Combine(Path.GetTempPath(), "jp-smoke-" + Guid.NewGuid().ToString("N") + ".txt");
            bool written = false;
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var form = new Form { Text = "节拍 · 隔离测试", ClientSize = new Size(410, 160),
                        ShowInTaskbar = false, Opacity = 0, StartPosition = FormStartPosition.Manual,
                        Location = new Point(-18000, -18000) })
                using (var title = new TextBox { Location = new Point(20, 20), Width = 240 })
                using (var due = new DateTimePicker { Location = new Point(20, 60), Width = 240 })
                using (var save = new Button { Location = new Point(280, 60), Text = "保存" })
                using (var status = new Label { Location = new Point(20, 116), AutoSize = true })
                {
                    form.Controls.AddRange(new Control[] { title, due, save, status });
                    string sample = "测试项目 · 🗓";
                    DateTime selected = new DateTime(2028, 2, 29);
                    var saved = 0;
                    save.Click += delegate {
                        var bytes = Encoding.UTF8.GetBytes(title.Text + "\n" + due.Value.ToString("yyyy-MM-dd",
                            System.Globalization.CultureInfo.InvariantCulture));
                        using (var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        {
                            written = true;
                            stream.Write(bytes, 0, bytes.Length);
                            stream.Flush(true);
                        }
                        saved++;
                        status.Text = "保存成功";
                    };
                    // Handle creation and click run on the Windows UI thread. No global input or screen capture.
                    int code = 21;
                    form.Shown += delegate {
                        try
                        {
                            Expect(form.IsHandleCreated && title.IsHandleCreated && save.IsHandleCreated && due.IsHandleCreated);
                            title.Text = sample;
                            Expect(title.Text == sample);
                            due.Value = selected;
                            Expect(due.Value.Date == selected);
                            save.PerformClick();
                            Expect(saved == 1 && status.Text == "保存成功");
                            Expect(File.ReadAllText(file, Encoding.UTF8) == sample + "\n2028-02-29");
                            File.Delete(file);
                            Expect(!File.Exists(file));
                            written = false;
                            code = checks == 6 ? 0 : 23;
                        }
                        catch { code = 22; }
                        finally { form.Close(); }
                    };
                    Application.Run(form);
                    return code;
                }
            }
            catch { return 24; }
            finally
            {
                if (written) { try { File.Delete(file); } catch { } }
            }
        }
    }
}
