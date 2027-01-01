import { Modal } from 'ant-design-vue';

export function confirmDiscardChanges(title: string) {
  return new Promise<boolean>((resolve) => {
    Modal.confirm({
      autoFocusButton: 'cancel',
      cancelText: '继续编辑',
      centered: true,
      okButtonProps: { danger: true },
      okText: '放弃修改',
      title,
      onCancel: () => resolve(false),
      onOk: () => resolve(true),
    });
  });
}
