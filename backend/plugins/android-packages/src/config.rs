//! 部署者配置的严格模型；只在有效执行上下文中读取。
pub(crate) mod paths;
mod reading;
use crate::error::{Error, Result};
pub(crate) use reading::controlled;
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Clone, Copy)]
pub(crate) enum Tool {
    Apkanalyzer,
    Apksigner,
    Bundletool,
    Apktool,
}

#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Entry {
    Executable { executable: String },
    JavaJar { jar: PathBuf },
    JavaClasspath { classpath: PathBuf },
}

#[derive(Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Tools {
    pub java: Option<String>,
    pub aapt2: Option<PathBuf>,
    pub apkanalyzer: Option<Entry>,
    pub apksigner: Option<Entry>,
    pub bundletool: Option<Entry>,
    pub apktool: Option<Entry>,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Signing {
    pub keystore: PathBuf,
    pub alias: String,
    pub store_password_file: PathBuf,
    pub key_password_file: PathBuf,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Config {
    pub format_version: u32,
    #[serde(default)]
    pub tools: Tools,
    pub signing: Option<Signing>,
    pub scratch_root: Option<PathBuf>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            format_version: 1,
            tools: Tools::default(),
            signing: None,
            scratch_root: None,
        }
    }
}

fn text(value: &str) -> Result<()> {
    if value.trim().is_empty() || value.len() > 4096 || value.chars().any(char::is_control) {
        return Err(Error::Invalid("配置字符串为空、超限或含控制符"));
    }
    Ok(())
}

fn absolute(path: &std::path::Path) -> Result<()> {
    text(path.to_str().ok_or(Error::Invalid("配置路径须为UTF-8"))?)?;
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(Error::Invalid("配置路径须为不含越界的绝对路径"));
    }
    Ok(())
}

fn program(value: &str) -> Result<()> {
    text(value)?;
    let path = std::path::Path::new(value);
    if !path.is_absolute()
        && (path.components().count() != 1
            || value.contains(['/', '\\'])
            || value.chars().any(char::is_whitespace)
            || value == "."
            || value == "..")
    {
        return Err(Error::Invalid("工具入口须为绝对路径或单一程序名"));
    }
    Ok(())
}

#[cfg(test)]
mod tests;

impl Config {
    pub(super) fn validate(&self) -> Result<()> {
        if self.format_version != 1 {
            return Err(Error::Invalid("配置版本必须为1"));
        }
        if let Some(java) = &self.tools.java {
            program(java)?;
        }
        if let Some(aapt2) = &self.tools.aapt2 {
            absolute(aapt2)?;
        }
        for (tool, entry) in [
            (Tool::Apkanalyzer, &self.tools.apkanalyzer),
            (Tool::Apksigner, &self.tools.apksigner),
            (Tool::Bundletool, &self.tools.bundletool),
            (Tool::Apktool, &self.tools.apktool),
        ] {
            match entry {
                None => {}
                Some(Entry::Executable { executable })
                    if matches!(tool, Tool::Apkanalyzer | Tool::Apksigner) =>
                {
                    program(executable)?
                }
                Some(Entry::JavaJar { jar }) if !matches!(tool, Tool::Apkanalyzer) => {
                    absolute(jar)?
                }
                Some(Entry::JavaClasspath { classpath }) if matches!(tool, Tool::Apkanalyzer) => {
                    absolute(classpath)?
                }
                _ => return Err(Error::Invalid("工具入口类型不符合配置契约")),
            }
        }
        if let Some(root) = &self.scratch_root {
            absolute(root)?;
        }
        if let Some(signing) = &self.signing {
            for path in [
                &signing.keystore,
                &signing.store_password_file,
                &signing.key_password_file,
            ] {
                absolute(path)?;
            }
            text(&signing.alias)?;
            if signing.alias.len() > 200 {
                return Err(Error::Invalid("签名别名超过200字节"));
            }
        }
        Ok(())
    }

    pub(crate) async fn command(
        &self,
        tool: Tool,
        scratch: &std::path::Path,
        context: &deviceforge_plugin_runtime::InvocationContext,
    ) -> Result<(String, Vec<String>)> {
        context.check()?;
        let entry = match tool {
            Tool::Apkanalyzer => &self.tools.apkanalyzer,
            Tool::Apksigner => &self.tools.apksigner,
            Tool::Bundletool => &self.tools.bundletool,
            Tool::Apktool => &self.tools.apktool,
        };
        match entry
            .as_ref()
            .ok_or(Error::Dependency("部署者未配置所需工具"))?
        {
            Entry::Executable { executable } => {
                if std::path::Path::new(executable).is_absolute() {
                    paths::regular(std::path::Path::new(executable), false, context).await?;
                }
                Ok((executable.clone(), Vec::new()))
            }
            Entry::JavaJar { jar } | Entry::JavaClasspath { classpath: jar } => {
                paths::regular(jar, false, context).await?;
                let java = self
                    .tools
                    .java
                    .as_ref()
                    .ok_or(Error::Dependency("部署者未配置Java入口"))?;
                if std::path::Path::new(java).is_absolute() {
                    paths::regular(std::path::Path::new(java), false, context).await?;
                }
                let path = jar.to_str().ok_or(Error::Invalid("JAR路径须为UTF-8"))?;
                let args = if matches!(tool, Tool::Apkanalyzer) {
                    let aapt2 = self.tools.aapt2.as_deref().ok_or(Error::Dependency(
                        "APK 分析器需要 Android Build Tools，请补装 AAPT2",
                    ))?;
                    let tools = analyzer_tools(aapt2, scratch, context).await?;
                    vec![
                        "-Xmx256m".into(),
                        format!("-Dcom.android.sdklib.toolsdir={}", tools.display()),
                        format!("-Duser.home={}", scratch.display()),
                        "-classpath".into(),
                        path.into(),
                        "com.android.tools.apk.analyzer.ApkAnalyzerCli".into(),
                    ]
                } else {
                    vec!["-Xmx256m".into(), "-jar".into(), path.into()]
                };
                Ok((java.clone(), args))
            }
        }
    }
}

// Android 的命令行工具从 cmdline-tools/<版本> 向上查找 SDK，再从
// build-tools/<版本> 读取 AAPT2。两个官方归档在共享仓库中独立且只读。
async fn analyzer_tools(
    aapt2: &std::path::Path,
    scratch: &std::path::Path,
    context: &deviceforge_plugin_runtime::InvocationContext,
) -> Result<PathBuf> {
    let properties = aapt2.with_file_name("source.properties");
    if paths::regular(aapt2, false, context).await?.len() > 64 * 1024 * 1024
        || paths::regular(&properties, false, context).await?.len() > 64 * 1024
    {
        return Err(Error::TooLarge);
    }
    controlled(context, async {
        let sdk = scratch.join("android-sdk");
        let tools = sdk.join("cmdline-tools").join("latest");
        let build = sdk.join("build-tools").join("35.0.0");
        tokio::fs::create_dir(&sdk)
            .await
            .map_err(|_| Error::Io("无法创建 APK 分析器的临时 SDK"))?;
        for dir in [&tools, &build] {
            tokio::fs::create_dir_all(dir)
                .await
                .map_err(|_| Error::Io("无法创建 APK 分析器的工具目录"))?;
        }
        for (file, name) in [
            (aapt2, if cfg!(windows) { "aapt2.exe" } else { "aapt2" }),
            (properties.as_path(), "source.properties"),
        ] {
            tokio::fs::copy(file, build.join(name))
                .await
                .map_err(|_| Error::Io("无法准备 APK 分析器的 Build Tools"))?;
        }
        Ok(tools)
    })
    .await
}
